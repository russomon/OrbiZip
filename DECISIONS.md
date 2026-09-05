# Decisions

This file records durable choices that future contributors should not need to rediscover.

## Application Boundary

**Decision:** Use a Tauri v2 desktop shell with a TypeScript/Vite frontend and a Rust backend.

**Rationale:** The UI remains small and platform-native while password handling, filesystem access,
archive creation, compression, encryption, and extraction stay inside compiled application code.

**Consequences:** Frontend/backend requests use Tauri commands with camelCase JSON fields. Avoid
moving sensitive operations into JavaScript or external command-line programs.

## Protection Modes

**Decision:** Offer three protection modes with distinct compatibility/security tradeoffs.

- Compatible ZIP is the default and uses legacy ZipCrypto for broad built-in extractor support.
- Strong ZIP uses WinZip AES-256 and may require an AES-capable extractor.
- Secure Container uses the `.zipenc` extension and protects contents, filenames, and structure.

**Consequences:** Compatible and Strong archives remain standard `.zip` files, and internal names
remain visible without a password. User-facing descriptions must not imply that Compatible ZIP is
strong encryption.

## Secure Container Format

**Decision:** Secure Container format version 1 is a PAX TAR stream compressed with Zstandard and
then encrypted with age passphrase encryption: `TAR -> Zstandard -> age -> .zipenc`.

The encrypted payload contains `.zip_encrypt_container_manifest.json` with:

- `format`: `zip-encrypt-secure-container`
- `formatVersion`: `1`
- `inner`: `pax-tar`
- `compression`: `zstd`
- `encryption`: `age-v1-passphrase`

**Rationale:** Encrypting the complete compressed package hides names and directory structure and
provides authenticated encryption.

**Consequences:** Changes to the pipeline, manifest, or path rules are file-format changes and need
an explicit compatibility plan plus fixture-based round-trip tests. `.zipenc` is registered as an
owned application document type so the OS can open containers with Zip Encrypt.

## Compression Levels

**Decision:** ZIP modes expose Deflate levels 0 through 9 and default to level 6. Secure Container
maps Fast, Balanced, and Smaller to Zstandard levels 1, 6, and 12; Balanced is the default.

**Consequences:** Backend validation must remain aligned with the frontend controls.

## Filesystem Safety

**Decision:** Write new archives to a unique temporary file beside the requested destination,
flush and sync it, then rename it into place. Extract secure containers into a temporary staging
directory before moving top-level outputs to the destination.

**Rationale:** Failed writes or decryptions should not leave a partial final output.

**Consequences:** Preserve overwrite preflight checks, cleanup paths, traversal rejection,
destination self-skip behavior, and `follow_links(false)`. Unsupported filesystem entry types are
skipped and counted rather than followed.

## Source Naming

**Decision:** Each selected source keeps its basename as the archive root. Repeated root names are
made unique with `-2`, `-3`, and so on.

## Native Open Events

**Decision:** Queue `.zipenc` paths from launch arguments and native open events in Rust, then let
the frontend drain the queue through `take_pending_open_files`. Runtime opens also emit
`zipenc-opened`.

**Consequences:** Preserve both cold-start and already-running application paths when changing
file-association behavior.

## Versioning

**Decision:** Every application change increments all JavaScript, Rust, lockfile, and Tauri version
fields together. Documentation-only changes do not increment the application version.
