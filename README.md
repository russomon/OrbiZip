# OrbiZip

A lightweight Tauri v2 desktop app for packaging and protecting files and folders.
Compression and encryption run inside the Rust application without passing passwords to
command-line tools.

## Protection Modes

- **Compatible ZIP** is the default and uses weak legacy ZipCrypto when password protection is enabled.
- **Strong ZIP** uses WinZip AES-256. Some built-in ZIP tools require an AES-capable third-party app.
- **Secure Container** creates an encrypted `.zipenc` file using age passphrase encryption. It protects file contents, filenames, and folder structure, and requires OrbiZip or a compatible recovery tool to unlock.

Both ZIP modes can create an unencrypted archive by turning off password protection. ZIP
archives expose file and folder names even when password protection is on. Level 0 stores files
without compression. Secure Container encrypts the complete internal package.

## Extract Archives

Use the Unlock tab to extract Compatible ZIP, Strong ZIP, and Secure Container archives. Select
the archive and a destination, then enter its password if it is protected. Leave the password
blank for an unencrypted ZIP.

On macOS, use Finder's **Open With > OrbiZip** to load a ZIP directly in Unlock.

## Secure Container Compression

Secure Container offers No Compression, Fast, Balanced, and Smaller. Balanced uses Zstandard
and is the default. OrbiZip opens existing `.zipenc` files created under the previous app name.

## Development

```sh
npm install
npm run tauri:dev
```

## Build

```sh
npm run tauri:build
```

## Test

```sh
cargo test --manifest-path src-tauri/Cargo.toml
```

## Shared Development Context

Coding agents and contributors should begin with `AGENTS.md`. Current work, future tasks,
durable decisions, workflow, architecture, and repository navigation are maintained in the
linked shared-context documents described there.

## License

OrbiZip is available under the [MIT License](LICENSE).
