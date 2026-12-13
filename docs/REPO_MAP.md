# Repository Map

## Shared Context

- `AGENTS.md`: concise repository rules for every coding agent.
- `CLAUDE.md`: Claude-specific guidance only.
- `CURRENT_WORK.md`: current branch/worktree handoff.
- `NEXT_STEPS.md`: prioritized work queue.
- `DECISIONS.md`: durable architecture, format, security, and workflow decisions.
- `SHARED_CODING_WORKFLOW.md`: startup, development, validation, and close procedure.
- `docs/ARCHITECTURE.md`: system relationships and data flows.
- `docs/REPO_MAP.md`: this navigation guide.

## Frontend

- `index.html`: application structure and all Protect/Unlock form controls.
- `src/main.ts`: UI state, validation, Tauri IPC, dialogs, drag/drop, native-open response, and
  result rendering.
- `src/styles.css`: responsive layout and component styling.
- `vite.config.ts`: Vite server configuration (`127.0.0.1:1420`) and Tauri environment prefixes.
- `tsconfig.json`: strict TypeScript compiler settings; `npm run build` performs type checking.

## Rust / Tauri Backend

- `src-tauri/src/main.rs`: minimal executable entry point calling the library runner.
- `src-tauri/src/lib.rs`: request/result types, Tauri commands, ZIP creation, secure-container
  creation/extraction, path safety, overwrite handling, native open events, and all Rust tests.
- `src-tauri/Cargo.toml`: Rust package metadata and backend dependencies.
- `src-tauri/Cargo.lock`: pinned Rust dependency graph.
- `src-tauri/build.rs`: Tauri build hook.
- `src-tauri/tauri.conf.json`: product/version metadata, window sizes, bundling, icons, and
  `.zipenc` file association.
- `src-tauri/capabilities/default.json`: main-window Tauri permissions (`core` and dialogs).

## Tests

Rust tests are inline under `#[cfg(test)]` at the end of `src-tauri/src/lib.rs`. They cover:

- ZipCrypto archive creation and password decryption;
- AES-256 directory archive creation;
- secure-container manifest/content round trip; and
- secure-container extraction.

There is currently no standalone frontend test suite or CI workflow.

## Assets

- `assets/branding/app-icon/`: original OrbiZip icon package, including the SVG master,
  transparent 1024x1024 PNG, and supplied ICNS.
- `src-tauri/icons/app-icon.png`: build copy of the 1024x1024 PNG.
- `src-tauri/icons/icon.icns`: macOS application icon.
- `src-tauri/icons/icon.ico`: Windows application icon.
- `src-tauri/icons/*.png`, `src-tauri/icons/ios/`, and `src-tauri/icons/android/`: generated
  platform icon sizes checked into source control.

## Package and Build Metadata

- `package.json`: npm scripts and frontend/Tauri JavaScript dependencies.
- `package-lock.json`: pinned npm dependency graph.
- `.gitignore`: excludes dependencies, frontend output, Rust/Tauri generated output, logs, and OS
  metadata.
- `README.md`: user-facing project overview and basic development commands.

## Generated or Local-Only Paths

These paths should not be committed:

- `node_modules/`: npm dependencies.
- `dist/`: Vite production frontend.
- `src-tauri/target/`: Rust build and packaged desktop artifacts.
- `src-tauri/gen/`: generated mobile projects.
- `*.log` and `.DS_Store`.
