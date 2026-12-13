# Repository Guidance

## Purpose

OrbiZip is a lightweight Tauri v2 desktop application that creates plain or password-protected
ZIP files and encrypted `.zipenc` containers. The TypeScript frontend owns interaction and
validation; the Rust backend owns filesystem access, compression, encryption, extraction,
and native file-open handling.

## Start Here

Before changing code:

1. Inspect `git status --short --branch`, the current branch, and its upstream.
2. Read `CURRENT_WORK.md` and `NEXT_STEPS.md`.
3. Consult `DECISIONS.md` before changing formats, encryption, compatibility, or release rules.
4. Use `docs/ARCHITECTURE.md` and `docs/REPO_MAP.md` to locate the relevant implementation.
5. Follow `SHARED_CODING_WORKFLOW.md` for synchronization, validation, and session close.

## Engineering Rules

- Preserve unrelated and uncommitted work. Never reset, discard, or overwrite it.
- Inspect existing code before introducing a new pattern or dependency.
- Keep changes focused; do not combine feature work with opportunistic refactors.
- Keep passwords inside application memory. Never log, persist, or pass them to shell tools.
- Preserve secure-container format compatibility, safe extraction-path checks, and temporary-file
  finalization unless an intentional, documented migration replaces them.
- Do not follow source symlinks or include the destination archive inside itself.
- Treat Compatible ZIP as legacy interoperability, not strong security. Keep user-facing wording
  accurate about filename visibility and encryption strength.
- Every application change must increment the version consistently in `package.json`,
  `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and
  `src-tauri/tauri.conf.json`. Documentation-only changes do not require a version bump.
- Add or update focused Rust tests when archive, encryption, extraction, overwrite, or path
  behavior changes. Visually verify meaningful UI changes at the configured launch size and
  minimum window size.
- Do not commit generated `dist/`, `src-tauri/target/`, `src-tauri/gen/`, dependency caches, logs,
  or `.DS_Store` files.

## Validation Baseline

Run the checks appropriate to the change:

```sh
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri:build
```

There is currently no dedicated lint script. Do not claim lint validation unless one is added
and run.

## Shared Context

- `CURRENT_WORK.md`: compact handoff for the exact worktree state.
- `NEXT_STEPS.md`: prioritized actionable work queue.
- `DECISIONS.md`: durable architecture, format, security, and workflow decisions.
- `SHARED_CODING_WORKFLOW.md`: session operating procedure for all coding agents.
- `docs/ARCHITECTURE.md`: component relationships and important data flows.
- `docs/REPO_MAP.md`: path-oriented navigation guide.
- `CLAUDE.md`: Claude-specific notes only; universal guidance belongs here.
