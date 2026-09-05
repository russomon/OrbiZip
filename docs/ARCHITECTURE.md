# Architecture

## System Purpose

Zip Encrypt is a local desktop application for protecting selected files and folders. It can write
interoperable password-protected ZIP files or a secure `.zipenc` container that also conceals file
and directory names. It can unlock `.zipenc` containers it created.

## High-Level Architecture

The application has two runtime layers:

1. A single-page HTML/TypeScript interface rendered in Tauri's webview.
2. A Rust Tauri backend that validates requests again and performs all filesystem, compression,
   encryption, extraction, and native open-event work.

The frontend invokes Rust commands through Tauri IPC. There is no server process, database, cloud
service, analytics integration, or external encryption executable.

## Major Components

### Frontend Shell

`index.html` defines Protect and Unlock views, source/output controls, protection modes, password
fields, compression controls, alerts, and result regions. `src/styles.css` provides the complete
responsive visual system.

### Frontend Controller

`src/main.ts` owns in-memory UI state and DOM rendering. It:

- selects files/folders through `@tauri-apps/plugin-dialog`;
- handles drag-and-drop paths from the current webview;
- validates required UI fields and password confirmation;
- maps UI compression choices to backend values;
- invokes `create_archive`, `extract_container`, and `take_pending_open_files`;
- switches to Unlock when a `.zipenc` document is opened by the OS; and
- renders progress, errors, and operation summaries.

Frontend validation is for feedback. Rust validation remains authoritative.

### Rust Application Backend

`src-tauri/src/lib.rs` contains the Tauri commands and implementation. It validates paths,
password presence, overwrite policy, and compression ranges before selecting the ZIP or secure
container pipeline. `src-tauri/src/main.rs` is only the executable entry point.

### ZIP Pipeline

Compatible and Strong modes traverse each source with `walkdir` without following links. Files
are Deflate-compressed through the `zip` crate. Compatible mode applies deprecated ZipCrypto;
Strong mode applies WinZip AES-256. Directory entries are stored, and regular files receive
Unix-style permissions in their archive metadata.

### Secure Container Pipeline

The writer constructs a TAR stream containing a format manifest and selected source trees, feeds
it through a Zstandard encoder, and wraps the compressed stream in age passphrase encryption. The
final file uses `.zipenc`.

The reader reverses the pipeline (`age -> Zstandard -> TAR`), validates every output path, skips
the internal manifest, and extracts only regular files and directories into staging.

### Native File Association

`src-tauri/tauri.conf.json` registers `.zipenc` as `com.orbit.zipencrypt.container`. Rust captures
both startup arguments and native open events. A mutex-protected queue bridges cold-start timing;
the frontend drains it and listens for `zipenc-opened` while running.

## Data Flows

### Create ZIP or Secure Container

1. The user selects files/folders and an output path in the frontend.
2. Frontend validation constructs an `ArchiveRequest` with paths, password, mode, compression, and
   overwrite preference.
3. Rust validates the request and creates a unique temporary file beside the destination.
4. Rust traverses each source, skips unsupported entries and the destination itself, and writes the
   chosen format.
5. The writer flushes and syncs the temporary file.
6. If overwrite is allowed, the old destination is removed only after the new output succeeds.
7. The temporary file is renamed to the requested output and statistics return to the UI.

### Unlock Secure Container

1. The UI sends a `ContainerExtractRequest` containing the container, destination directory,
   password, and overwrite preference.
2. Rust creates a unique staging directory under the destination.
3. age decrypts, Zstandard decompresses, and TAR entries are inspected.
4. `safe_extract_path` rejects absolute, parent, prefix, and root components.
5. Regular files/directories are written to staging; unsupported entry types are skipped.
6. Rust preflights destination collisions when overwrite is disabled, then moves top-level staged
   outputs into place and removes staging.

## Persistence and State

- User outputs (`.zip` and `.zipenc`) are the primary persistent data.
- Temporary archive files are created next to their final output for rename-based finalization.
- Temporary extraction directories are created inside the selected destination and cleaned after
  success or failure.
- Frontend operation state is in memory. The committed baseline has no application database or
  user-settings file.
- Pending OS-open paths live only in a Rust `Mutex<Vec<String>>` for the process lifetime.

## External Dependencies

- Tauri v2 and `tauri-plugin-dialog`: desktop shell, IPC, file dialogs, and open events.
- `zip`: Deflate, ZipCrypto, and WinZip AES archive writing/reading.
- `age`: passphrase-based authenticated encryption for secure containers.
- `zstd`: secure-container compression.
- `tar`: inner archive stream for secure containers.
- `walkdir`: deterministic recursive source traversal without following symlinks.
- Vite and TypeScript: frontend development, checking, and production bundling.

No external network service is required at runtime.

## Build and Runtime Model

During development, Vite serves the frontend on `127.0.0.1:1420` and Tauri hosts it in the desktop
webview. Production builds run TypeScript checking and Vite bundling, compile the Rust binary, and
package platform application artifacts with the icon and `.zipenc` association.

The configured desktop window launches at 920x680 and has a 720x560 minimum size.

## Important Architectural Constraints

- Passwords must not leave application memory through logs, shell arguments, or persisted config.
- Secure Container format version 1 is a compatibility contract; update `DECISIONS.md` and add
  migration/fixture tests before changing it.
- Extraction must remain resistant to path traversal and should not expose partially decrypted
  output on failure.
- Archive creation must avoid recursively adding its own destination.
- Source traversal does not follow symlinks.
- Frontend and Rust request fields rely on Serde camelCase mapping and must evolve together.

## Related Documentation

- `DECISIONS.md` for durable format and safety decisions.
- `docs/REPO_MAP.md` for implementation locations.
- `CURRENT_WORK.md` for the exact worktree handoff.
