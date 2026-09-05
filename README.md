# Zip Encrypt

A lightweight Tauri v2 desktop app for protecting files and folders with a password.
Compression and encryption run inside the Rust application without passing passwords to
command-line tools.

## Protection Modes

- **Compatible ZIP** uses legacy ZipCrypto and is the default. It opens with built-in ZIP tools on most computers, but provides weak encryption.
- **Strong ZIP** uses WinZip AES-256. Some built-in ZIP tools require an AES-capable third-party app.
- **Secure Container** creates a `.zipenc` file using age passphrase encryption and Zstandard compression. It protects file contents, filenames, and folder structure, and requires Zip Encrypt or a compatible recovery tool to unlock.

Compatible and Strong ZIP archives expose the names and folder structure of their contents
without the password. Secure Container encrypts the complete internal package.

## Secure Container Compression

Secure Container offers Fast, Balanced, and Smaller Zstandard presets. Balanced is the
default and is recommended for most files.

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
