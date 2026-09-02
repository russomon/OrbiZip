use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, BufWriter, Cursor, Write},
    path::{Component, Path, PathBuf},
    process,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, State};
use thiserror::Error;
use walkdir::WalkDir;
use zip::{
    result::{ZipError, ZipResult},
    unstable::write::FileOptionsExt,
    write::{SimpleFileOptions, ZipWriter},
    AesMode, CompressionMethod,
};

#[derive(Debug, Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
enum EncryptionChoice {
    Strong,
    Compatible,
    SecureContainer,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveRequest {
    sources: Vec<String>,
    output_path: String,
    password: String,
    encryption: EncryptionChoice,
    compression_level: i64,
    overwrite: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContainerExtractRequest {
    container_path: String,
    output_directory: String,
    password: String,
    overwrite: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveResult {
    output_path: String,
    file_count: usize,
    directory_count: usize,
    skipped_count: usize,
    bytes_in: u64,
    bytes_out: u64,
    encryption: EncryptionChoice,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ContainerExtractResult {
    output_directory: String,
    file_count: usize,
    directory_count: usize,
    skipped_count: usize,
    bytes_out: u64,
}

#[derive(Default)]
struct ArchiveStats {
    file_count: usize,
    directory_count: usize,
    skipped_count: usize,
    bytes_in: u64,
}

#[derive(Default)]
struct PendingOpenFiles {
    paths: Mutex<Vec<String>>,
}

#[derive(Debug, Error)]
enum ArchiveError {
    #[error("Choose at least one source.")]
    EmptySources,
    #[error("Enter a password.")]
    EmptyPassword,
    #[error("Choose a save path.")]
    EmptyOutput,
    #[error("Source does not exist: {0}")]
    MissingSource(String),
    #[error("Container does not exist: {0}")]
    MissingContainer(String),
    #[error("Archive already exists. Enable overwrite or choose another path.")]
    OutputExists,
    #[error("The save folder does not exist: {0}")]
    MissingOutputParent(String),
    #[error("The output folder does not exist: {0}")]
    MissingOutputDirectory(String),
    #[error("Could not create a safe archive entry name for: {0}")]
    InvalidArchiveName(String),
    #[error("ZIP compression level must be between 0 and 9.")]
    InvalidZipCompressionLevel,
    #[error("Secure Container compression must be Fast, Balanced, or Smaller.")]
    InvalidContainerCompressionLevel,
    #[error("File operation failed: {0}")]
    Io(#[from] io::Error),
    #[error("ZIP operation failed: {0}")]
    Zip(#[from] ZipError),
    #[error("Directory walk failed: {0}")]
    Walk(#[from] walkdir::Error),
    #[error("Secure container operation failed: {0}")]
    Container(String),
    #[error("Extracted item already exists. Enable overwrite or choose another folder.")]
    ExtractOutputExists,
}

#[tauri::command]
fn create_archive(request: ArchiveRequest) -> Result<ArchiveResult, String> {
    create_archive_impl(request).map_err(|error| error.to_string())
}

#[tauri::command]
fn extract_container(request: ContainerExtractRequest) -> Result<ContainerExtractResult, String> {
    extract_container_impl(request).map_err(|error| error.to_string())
}

#[tauri::command]
fn take_pending_open_files(pending: State<'_, PendingOpenFiles>) -> Vec<String> {
    with_pending_open_files(&pending, |paths| paths.drain(..).collect())
}

fn create_archive_impl(request: ArchiveRequest) -> Result<ArchiveResult, ArchiveError> {
    if request.sources.is_empty() {
        return Err(ArchiveError::EmptySources);
    }
    if request.password.is_empty() {
        return Err(ArchiveError::EmptyPassword);
    }
    if request.output_path.trim().is_empty() {
        return Err(ArchiveError::EmptyOutput);
    }
    match request.encryption {
        EncryptionChoice::SecureContainer if ![1, 6, 12].contains(&request.compression_level) => {
            return Err(ArchiveError::InvalidContainerCompressionLevel);
        }
        EncryptionChoice::Strong | EncryptionChoice::Compatible
            if !(0..=9).contains(&request.compression_level) =>
        {
            return Err(ArchiveError::InvalidZipCompressionLevel);
        }
        _ => {}
    }

    let output_path = PathBuf::from(request.output_path.trim());
    if output_path.exists() && !request.overwrite {
        return Err(ArchiveError::OutputExists);
    }

    if let Some(parent) = output_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        if !parent.exists() {
            return Err(ArchiveError::MissingOutputParent(
                parent.display().to_string(),
            ));
        }
    }

    let output_abs = absolutize(&output_path)?;
    let temp_path = unique_temp_path(&output_path)?;

    let write_result = match request.encryption {
        EncryptionChoice::SecureContainer => {
            write_secure_container(&request, &temp_path, &output_abs)
        }
        EncryptionChoice::Strong | EncryptionChoice::Compatible => {
            write_zip_archive(&request, &temp_path, &output_abs)
        }
    };
    if write_result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    let stats = write_result?;

    if output_path.exists() {
        fs::remove_file(&output_path)?;
    }
    fs::rename(&temp_path, &output_path)?;

    let bytes_out = fs::metadata(&output_path)?.len();

    Ok(ArchiveResult {
        output_path: output_path.display().to_string(),
        file_count: stats.file_count,
        directory_count: stats.directory_count,
        skipped_count: stats.skipped_count,
        bytes_in: stats.bytes_in,
        bytes_out,
        encryption: request.encryption,
    })
}

fn extract_container_impl(
    request: ContainerExtractRequest,
) -> Result<ContainerExtractResult, ArchiveError> {
    if request.container_path.trim().is_empty() {
        return Err(ArchiveError::MissingContainer("".to_string()));
    }
    if request.password.is_empty() {
        return Err(ArchiveError::EmptyPassword);
    }
    if request.output_directory.trim().is_empty() {
        return Err(ArchiveError::EmptyOutput);
    }

    let container_path = PathBuf::from(request.container_path.trim());
    if !container_path.exists() {
        return Err(ArchiveError::MissingContainer(
            container_path.display().to_string(),
        ));
    }

    let output_directory = PathBuf::from(request.output_directory.trim());
    if !output_directory.is_dir() {
        return Err(ArchiveError::MissingOutputDirectory(
            output_directory.display().to_string(),
        ));
    }

    let staging_path = unique_temp_path(&output_directory.join(".zipenc-extract"))?;
    fs::create_dir(&staging_path)?;

    let extract_result = extract_container_to_staging(&request, &container_path, &staging_path);
    if extract_result.is_err() {
        let _ = fs::remove_dir_all(&staging_path);
    }
    let stats = extract_result?;

    let finalize_result = finalize_extraction(&staging_path, &output_directory, request.overwrite);
    if finalize_result.is_err() {
        let _ = fs::remove_dir_all(&staging_path);
    }
    finalize_result?;
    let _ = fs::remove_dir_all(&staging_path);

    Ok(ContainerExtractResult {
        output_directory: output_directory.display().to_string(),
        file_count: stats.file_count,
        directory_count: stats.directory_count,
        skipped_count: stats.skipped_count,
        bytes_out: stats.bytes_in,
    })
}

fn extract_container_to_staging(
    request: &ContainerExtractRequest,
    container_path: &Path,
    staging_path: &Path,
) -> Result<ArchiveStats, ArchiveError> {
    let file = File::open(container_path)?;
    let decryptor =
        age::Decryptor::new(file).map_err(|error| ArchiveError::Container(error.to_string()))?;
    let identity =
        age::scrypt::Identity::new(age::secrecy::SecretString::from(request.password.clone()));
    let reader = decryptor
        .decrypt(std::iter::once(&identity as &dyn age::Identity))
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let decoder = zstd::stream::read::Decoder::new(reader)
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let mut tar = tar::Archive::new(decoder);
    let mut stats = ArchiveStats::default();

    for entry in tar
        .entries()
        .map_err(|error| ArchiveError::Container(error.to_string()))?
    {
        let mut entry = entry.map_err(|error| ArchiveError::Container(error.to_string()))?;
        let path = entry
            .path()
            .map_err(|error| ArchiveError::Container(error.to_string()))?
            .to_path_buf();

        if path == Path::new(".zip_encrypt_container_manifest.json") {
            stats.skipped_count += 1;
            continue;
        }

        let output_path = safe_extract_path(staging_path, &path)?;
        if entry.header().entry_type().is_dir() {
            fs::create_dir_all(&output_path)?;
            stats.directory_count += 1;
        } else if entry.header().entry_type().is_file() {
            if let Some(parent) = output_path.parent() {
                fs::create_dir_all(parent)?;
            }
            entry
                .unpack(&output_path)
                .map_err(|error| ArchiveError::Container(error.to_string()))?;
            stats.bytes_in += fs::metadata(&output_path)?.len();
            stats.file_count += 1;
        } else {
            stats.skipped_count += 1;
        }
    }

    Ok(stats)
}

fn write_zip_archive(
    request: &ArchiveRequest,
    temp_path: &Path,
    output_abs: &Path,
) -> Result<ArchiveStats, ArchiveError> {
    let file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(temp_path)?;
    let writer = BufWriter::new(file);
    let mut zip = ZipWriter::new(writer);
    let mut stats = ArchiveStats::default();
    let mut used_roots = HashMap::new();

    for source in &request.sources {
        let source_path = PathBuf::from(source);
        if !source_path.exists() {
            return Err(ArchiveError::MissingSource(source.clone()));
        }

        let source_path = source_path.canonicalize()?;
        let root_name = source_path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| ArchiveError::InvalidArchiveName(source_path.display().to_string()))?;
        let archive_root = unique_archive_root(root_name, &mut used_roots);

        add_source(
            &mut zip,
            &source_path,
            &archive_root,
            request,
            output_abs,
            &mut stats,
        )?;
    }

    let mut writer = zip.finish()?;
    writer.flush()?;
    let file = writer
        .into_inner()
        .map_err(|error| io::Error::new(io::ErrorKind::Other, error.to_string()))?;
    file.sync_all()?;

    Ok(stats)
}

fn write_secure_container(
    request: &ArchiveRequest,
    temp_path: &Path,
    output_abs: &Path,
) -> Result<ArchiveStats, ArchiveError> {
    let file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(temp_path)?;
    let writer = BufWriter::new(file);
    let encryptor = age::Encryptor::with_user_passphrase(age::secrecy::SecretString::from(
        request.password.clone(),
    ));
    let encrypted = encryptor
        .wrap_output(writer)
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let compressed = zstd::stream::Encoder::new(encrypted, request.compression_level as i32)
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let mut tar = tar::Builder::new(compressed);
    let mut stats = ArchiveStats::default();
    let mut used_roots = HashMap::new();

    add_container_manifest(&mut tar)?;

    for source in &request.sources {
        let source_path = PathBuf::from(source);
        if !source_path.exists() {
            return Err(ArchiveError::MissingSource(source.clone()));
        }

        let source_path = source_path.canonicalize()?;
        let root_name = source_path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| ArchiveError::InvalidArchiveName(source_path.display().to_string()))?;
        let archive_root = unique_archive_root(root_name, &mut used_roots);

        add_container_source(
            &mut tar,
            &source_path,
            &archive_root,
            output_abs,
            &mut stats,
        )?;
    }

    tar.finish()
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let compressed = tar
        .into_inner()
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let encrypted = compressed
        .finish()
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let writer = encrypted
        .finish()
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    let file = writer
        .into_inner()
        .map_err(|error| io::Error::new(io::ErrorKind::Other, error.to_string()))?;
    file.sync_all()?;

    Ok(stats)
}

fn add_container_manifest<W: Write>(tar: &mut tar::Builder<W>) -> Result<(), ArchiveError> {
    let manifest = serde_json::json!({
        "format": "zip-encrypt-secure-container",
        "formatVersion": 1,
        "inner": "pax-tar",
        "compression": "zstd",
        "encryption": "age-v1-passphrase"
    })
    .to_string();
    let mut header = tar::Header::new_gnu();
    header.set_size(manifest.len() as u64);
    header.set_mode(0o600);
    header.set_cksum();
    tar.append_data(
        &mut header,
        ".zip_encrypt_container_manifest.json",
        Cursor::new(manifest.into_bytes()),
    )
    .map_err(|error| ArchiveError::Container(error.to_string()))?;
    Ok(())
}

fn add_container_source<W: Write>(
    tar: &mut tar::Builder<W>,
    source: &Path,
    archive_root: &str,
    output_abs: &Path,
    stats: &mut ArchiveStats,
) -> Result<(), ArchiveError> {
    if source.is_file() {
        add_container_file(tar, source, Path::new(archive_root), stats)?;
        return Ok(());
    }

    if source.is_dir() {
        for entry in WalkDir::new(source).follow_links(false).sort_by_file_name() {
            let entry = entry?;
            let path = entry.path();

            if is_same_path(path, output_abs)? {
                stats.skipped_count += 1;
                continue;
            }

            let relative = path
                .strip_prefix(source)
                .map_err(|_| ArchiveError::InvalidArchiveName(path.display().to_string()))?;
            let name = container_name(archive_root, relative)?;

            if entry.file_type().is_dir() {
                add_container_directory(tar, &name, stats)?;
            } else if entry.file_type().is_file() {
                add_container_file(tar, path, &name, stats)?;
            } else {
                stats.skipped_count += 1;
            }
        }
    }

    Ok(())
}

fn add_container_directory<W: Write>(
    tar: &mut tar::Builder<W>,
    name: &Path,
    stats: &mut ArchiveStats,
) -> Result<(), ArchiveError> {
    let mut header = tar::Header::new_gnu();
    header.set_entry_type(tar::EntryType::Directory);
    header.set_size(0);
    header.set_mode(0o755);
    header.set_cksum();
    tar.append_data(&mut header, name, io::empty())
        .map_err(|error| ArchiveError::Container(error.to_string()))?;
    stats.directory_count += 1;
    Ok(())
}

fn add_container_file<W: Write>(
    tar: &mut tar::Builder<W>,
    path: &Path,
    name: &Path,
    stats: &mut ArchiveStats,
) -> Result<(), ArchiveError> {
    let mut source = File::open(path)?;
    let metadata = source.metadata()?;
    let mut header = tar::Header::new_gnu();
    header.set_size(metadata.len());
    header.set_mode(0o644);
    header.set_cksum();
    tar.append_data(&mut header, name, &mut source)
        .map_err(|error| ArchiveError::Container(error.to_string()))?;

    stats.file_count += 1;
    stats.bytes_in += metadata.len();
    Ok(())
}

fn add_source(
    zip: &mut ZipWriter<BufWriter<File>>,
    source: &Path,
    archive_root: &str,
    request: &ArchiveRequest,
    output_abs: &Path,
    stats: &mut ArchiveStats,
) -> Result<(), ArchiveError> {
    if source.is_file() {
        add_file(zip, source, archive_root.to_string(), request, stats)?;
        return Ok(());
    }

    if source.is_dir() {
        for entry in WalkDir::new(source).follow_links(false).sort_by_file_name() {
            let entry = entry?;
            let path = entry.path();

            if is_same_path(path, output_abs)? {
                stats.skipped_count += 1;
                continue;
            }

            let relative = path
                .strip_prefix(source)
                .map_err(|_| ArchiveError::InvalidArchiveName(path.display().to_string()))?;
            let name = archive_name(archive_root, relative, entry.file_type().is_dir())?;

            if entry.file_type().is_dir() {
                add_directory(zip, &name, stats)?;
            } else if entry.file_type().is_file() {
                add_file(zip, path, name, request, stats)?;
            } else {
                stats.skipped_count += 1;
            }
        }
    }

    Ok(())
}

fn add_directory(
    zip: &mut ZipWriter<BufWriter<File>>,
    name: &str,
    stats: &mut ArchiveStats,
) -> ZipResult<()> {
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .unix_permissions(0o755);
    zip.add_directory(name, options)?;
    stats.directory_count += 1;
    Ok(())
}

fn add_file(
    zip: &mut ZipWriter<BufWriter<File>>,
    path: &Path,
    name: String,
    request: &ArchiveRequest,
    stats: &mut ArchiveStats,
) -> Result<(), ArchiveError> {
    let mut source = File::open(path)?;
    let metadata = source.metadata()?;

    start_encrypted_file(zip, name, request)?;
    io::copy(&mut source, zip)?;

    stats.file_count += 1;
    stats.bytes_in += metadata.len();

    Ok(())
}

fn start_encrypted_file(
    zip: &mut ZipWriter<BufWriter<File>>,
    name: String,
    request: &ArchiveRequest,
) -> ZipResult<()> {
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .compression_level(Some(request.compression_level))
        .large_file(true)
        .unix_permissions(0o644);

    match request.encryption {
        EncryptionChoice::Strong => {
            zip.start_file(
                name,
                options.with_aes_encryption(AesMode::Aes256, &request.password),
            )?;
        }
        EncryptionChoice::Compatible => {
            zip.start_file(
                name,
                options.with_deprecated_encryption(request.password.as_bytes())?,
            )?;
        }
        EncryptionChoice::SecureContainer => {
            unreachable!("secure containers do not use ZIP entries")
        }
    }

    Ok(())
}

fn archive_name(root: &str, relative: &Path, is_dir: bool) -> Result<String, ArchiveError> {
    let mut parts = vec![root.to_string()];

    for component in relative.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_string_lossy().into_owned()),
            Component::CurDir => {}
            _ => {
                return Err(ArchiveError::InvalidArchiveName(
                    relative.display().to_string(),
                ))
            }
        }
    }

    let mut name = parts.join("/");
    if is_dir && !name.ends_with('/') {
        name.push('/');
    }

    Ok(name)
}

fn container_name(root: &str, relative: &Path) -> Result<PathBuf, ArchiveError> {
    let mut name = PathBuf::from(root);

    for component in relative.components() {
        match component {
            Component::Normal(part) => name.push(part),
            Component::CurDir => {}
            _ => {
                return Err(ArchiveError::InvalidArchiveName(
                    relative.display().to_string(),
                ))
            }
        }
    }

    Ok(name)
}

fn safe_extract_path(root: &Path, relative: &Path) -> Result<PathBuf, ArchiveError> {
    let mut output = root.to_path_buf();

    for component in relative.components() {
        match component {
            Component::Normal(part) => output.push(part),
            Component::CurDir => {}
            _ => {
                return Err(ArchiveError::InvalidArchiveName(
                    relative.display().to_string(),
                ))
            }
        }
    }

    Ok(output)
}

fn finalize_extraction(
    staging_path: &Path,
    output_directory: &Path,
    overwrite: bool,
) -> Result<(), ArchiveError> {
    let mut moves = Vec::new();
    for entry in fs::read_dir(staging_path)? {
        let entry = entry?;
        moves.push((entry.path(), output_directory.join(entry.file_name())));
    }

    if !overwrite {
        for (_, destination) in &moves {
            if destination.exists() {
                return Err(ArchiveError::ExtractOutputExists);
            }
        }
    }

    for (source, destination) in moves {
        if destination.exists() {
            if destination.is_dir() {
                fs::remove_dir_all(&destination)?;
            } else {
                fs::remove_file(&destination)?;
            }
        }
        fs::rename(source, destination)?;
    }

    Ok(())
}

fn with_pending_open_files<T>(
    pending: &PendingOpenFiles,
    action: impl FnOnce(&mut Vec<String>) -> T,
) -> T {
    match pending.paths.lock() {
        Ok(mut paths) => action(&mut paths),
        Err(poisoned) => {
            let mut paths = poisoned.into_inner();
            action(&mut paths)
        }
    }
}

fn push_pending_open_files(pending: &PendingOpenFiles, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    with_pending_open_files(pending, |pending_paths| pending_paths.extend(paths));
}

fn initial_open_files() -> Vec<String> {
    std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .filter(|path| is_zipenc_path(path))
        .map(|path| path.display().to_string())
        .collect()
}

fn is_zipenc_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("zipenc"))
}

#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
fn opened_url_paths(urls: &[tauri::Url]) -> Vec<String> {
    urls.iter()
        .filter_map(|url| url.to_file_path().ok())
        .filter(|path| is_zipenc_path(path))
        .map(|path| path.display().to_string())
        .collect()
}

fn unique_archive_root(root: &str, used_roots: &mut HashMap<String, usize>) -> String {
    let count = used_roots.entry(root.to_string()).or_insert(0);
    *count += 1;

    if *count == 1 {
        root.to_string()
    } else {
        format!("{root}-{}", *count)
    }
}

fn absolutize(path: &Path) -> io::Result<PathBuf> {
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        Ok(std::env::current_dir()?.join(path))
    }
}

fn is_same_path(path: &Path, other_abs: &Path) -> io::Result<bool> {
    Ok(absolutize(path)? == other_abs)
}

fn unique_temp_path(output_path: &Path) -> io::Result<PathBuf> {
    let parent = output_path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = output_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("archive.zip");
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| io::Error::new(io::ErrorKind::Other, error.to_string()))?
        .as_nanos();

    for attempt in 0..1000u16 {
        let candidate = parent.join(format!(
            ".{file_name}.{}.{}.{}.tmp",
            process::id(),
            stamp,
            attempt
        ));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "could not reserve a temporary archive path",
    ))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(PendingOpenFiles::default())
        .setup(|app| {
            let initial_paths = initial_open_files();
            if !initial_paths.is_empty() {
                let pending = app.state::<PendingOpenFiles>();
                push_pending_open_files(pending.inner(), initial_paths);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            create_archive,
            extract_container,
            take_pending_open_files
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    app.run(|app_handle, event| {
        #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
        if let tauri::RunEvent::Opened { urls } = event {
            let opened_paths = opened_url_paths(&urls);
            if !opened_paths.is_empty() {
                let pending = app_handle.state::<PendingOpenFiles>();
                push_pending_open_files(pending.inner(), opened_paths);
                let _ = app_handle.emit("zipenc-opened", ());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use tempfile::tempdir;
    use zip::ZipArchive;

    #[test]
    fn writes_password_protected_zipcrypto_archive() {
        let temp = tempdir().unwrap();
        let note_path = temp.path().join("note.txt");
        let output_path = temp.path().join("note.zip");
        fs::write(&note_path, "quiet secret").unwrap();

        let result = create_archive_impl(ArchiveRequest {
            sources: vec![note_path.display().to_string()],
            output_path: output_path.display().to_string(),
            password: "correct horse battery staple".to_string(),
            encryption: EncryptionChoice::Compatible,
            compression_level: 6,
            overwrite: false,
        })
        .unwrap();

        assert_eq!(result.file_count, 1);
        assert!(result.bytes_out > 0);

        let file = File::open(output_path).unwrap();
        let mut archive = ZipArchive::new(file).unwrap();
        let mut entry = archive
            .by_name_decrypt("note.txt", b"correct horse battery staple")
            .unwrap();
        let mut contents = String::new();
        entry.read_to_string(&mut contents).unwrap();
        assert_eq!(contents, "quiet secret");
    }

    #[test]
    fn writes_directory_with_aes_encryption() {
        let temp = tempdir().unwrap();
        let folder = temp.path().join("Project");
        let nested = folder.join("nested");
        let output_path = temp.path().join("Project.zip");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("clip.txt"), "scene one").unwrap();

        let result = create_archive_impl(ArchiveRequest {
            sources: vec![folder.display().to_string()],
            output_path: output_path.display().to_string(),
            password: "a much stronger password".to_string(),
            encryption: EncryptionChoice::Strong,
            compression_level: 6,
            overwrite: false,
        })
        .unwrap();

        assert_eq!(result.file_count, 1);
        assert!(result.directory_count >= 2);

        let file = File::open(output_path).unwrap();
        let mut archive = ZipArchive::new(file).unwrap();
        let mut entry = archive
            .by_name_decrypt("Project/nested/clip.txt", b"a much stronger password")
            .unwrap();
        let mut contents = String::new();
        entry.read_to_string(&mut contents).unwrap();
        assert_eq!(contents, "scene one");
    }

    #[test]
    fn writes_secure_container_with_encrypted_tar_payload() {
        let temp = tempdir().unwrap();
        let folder = temp.path().join("Project");
        let nested = folder.join("nested");
        let output_path = temp.path().join("Project.zipenc");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("clip.txt"), "scene one").unwrap();

        let result = create_archive_impl(ArchiveRequest {
            sources: vec![folder.display().to_string()],
            output_path: output_path.display().to_string(),
            password: "a container password".to_string(),
            encryption: EncryptionChoice::SecureContainer,
            compression_level: 12,
            overwrite: false,
        })
        .unwrap();

        assert_eq!(result.file_count, 1);
        assert!(result.directory_count >= 2);
        assert!(result.bytes_out > 0);

        let file = File::open(output_path).unwrap();
        let decryptor = age::Decryptor::new(file).unwrap();
        let identity = age::scrypt::Identity::new(age::secrecy::SecretString::from(
            "a container password".to_string(),
        ));
        let reader = decryptor
            .decrypt(std::iter::once(&identity as &dyn age::Identity))
            .unwrap();
        let decoder = zstd::stream::read::Decoder::new(reader).unwrap();
        let mut archive = tar::Archive::new(decoder);
        let mut found_clip = false;
        let mut found_manifest = false;

        for entry in archive.entries().unwrap() {
            let mut entry = entry.unwrap();
            let path = entry.path().unwrap().to_path_buf();
            if path == Path::new(".zip_encrypt_container_manifest.json") {
                found_manifest = true;
            }
            if path == Path::new("Project/nested/clip.txt") {
                let mut contents = String::new();
                entry.read_to_string(&mut contents).unwrap();
                assert_eq!(contents, "scene one");
                found_clip = true;
            }
        }

        assert!(found_manifest);
        assert!(found_clip);
    }

    #[test]
    fn extracts_secure_container_to_destination() {
        let temp = tempdir().unwrap();
        let folder = temp.path().join("Project");
        let nested = folder.join("nested");
        let output_path = temp.path().join("Project.zipenc");
        let extract_path = temp.path().join("Unlocked");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir_all(&extract_path).unwrap();
        fs::write(nested.join("clip.txt"), "scene one").unwrap();

        create_archive_impl(ArchiveRequest {
            sources: vec![folder.display().to_string()],
            output_path: output_path.display().to_string(),
            password: "a container password".to_string(),
            encryption: EncryptionChoice::SecureContainer,
            compression_level: 6,
            overwrite: false,
        })
        .unwrap();

        let result = extract_container_impl(ContainerExtractRequest {
            container_path: output_path.display().to_string(),
            output_directory: extract_path.display().to_string(),
            password: "a container password".to_string(),
            overwrite: false,
        })
        .unwrap();

        assert_eq!(result.file_count, 1);
        assert_eq!(
            fs::read_to_string(extract_path.join("Project/nested/clip.txt")).unwrap(),
            "scene one"
        );
    }
}
