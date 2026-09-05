# Shared Coding Workflow

This is the operating procedure for Codex, Claude Code, Cursor, and other coding agents sharing
this repository.

## Session Startup

1. Establish state before editing:

   ```sh
   git status --short --branch
   git branch --show-current
   git rev-parse --short HEAD
   git diff --stat
   git remote -v
   ```

2. Read `AGENTS.md`, `CURRENT_WORK.md`, `NEXT_STEPS.md`, and relevant architecture/decision docs.
3. Run `git fetch origin` when network access is available.
4. Check the branch upstream and ahead/behind state. Do not automatically switch to `main`.
5. If a clean current branch is merely behind its upstream, use a fast-forward-only pull:

   ```sh
   git pull --ff-only
   ```

6. Stop before synchronization if branches diverged, the upstream is ambiguous, or a pull could
   interfere with uncommitted work.
7. Preserve all existing modifications. Determine whether they are current work before touching
   overlapping files.

## During Development

- Inspect the implementation and local patterns before introducing abstractions or dependencies.
- Keep each change focused on one user goal and leave unrelated cleanup alone.
- Keep passwords and plaintext-sensitive operations inside the application; do not log credentials
  or delegate encryption to shell commands.
- Preserve `.zip` and `.zipenc` compatibility unless the user explicitly approves a migration.
- Update `DECISIONS.md` when a durable format, architecture, security, or workflow choice changes.
- Update `CURRENT_WORK.md` when the handoff state changes materially, and remove completed items
  from `NEXT_STEPS.md`.
- For every application change, update all five version locations listed in `AGENTS.md`.
- Never use destructive Git operations to clean a shared worktree.

## Validation

Choose checks based on the change and report exactly what ran.

Frontend type-check and production bundle:

```sh
npm run build
```

Rust compilation:

```sh
cargo check --manifest-path src-tauri/Cargo.toml
```

Rust archive/container tests:

```sh
cargo test --manifest-path src-tauri/Cargo.toml
```

Complete desktop bundle:

```sh
npm run tauri:build
```

For meaningful UI changes, run the app or local preview and visually inspect the configured
920x680 launch size and 720x560 minimum size. Exercise affected controls and error states.

No dedicated lint command is configured. `npm run build` includes TypeScript checking. Do not
invent or report unsupported checks.

Documentation and patch hygiene:

```sh
git diff --check
git diff --stat
git status --short --branch
```

## Session Close

1. Inspect all changed and staged files; confirm they belong to the requested task.
2. Run the appropriate validation and record any skipped checks or failures.
3. Update shared context only when current state or durable knowledge changed.
4. Prefer coherent commits. Keep unrelated pre-existing modifications out of new commits.
5. Push the current appropriate branch when requested or when the agreed workflow calls for a
   shared checkpoint. Never force-push or rewrite shared history.
6. Do not commit incomplete work merely to make the tree clean. If work remains uncommitted,
   explain it in `CURRENT_WORK.md` and in the final report.
7. Report the final branch, HEAD, upstream status, validation result, worktree state, and immediate
   next step.
