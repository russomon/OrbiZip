# Current Work

Updated: 2026-12-12

## Repository State

- Branch: `main`, tracking `origin/main`.
- The application baseline is OrbiZip `0.1.15`.

## Current Goal

Maintain the OrbiZip baseline and track distribution preparation in `NEXT_STEPS.md`.

## Completed Work

The dark-mode work adds a persisted Appearance selector with System, Light, and Dark options,
synchronizes the native Tauri theme, applies a complete dark color-token palette, and keeps the
browser preview from invoking unavailable Tauri APIs.

Version `0.1.10` adds optional passwords in both ZIP modes (on by default), uses Stored at ZIP
level 0, and adds a raw-block Zstandard preset for Secure Container. Secure Container still
requires a password and uses the existing `.zipenc` reader.

Version `0.1.12` renames the app to OrbiZip and keeps the existing bundle and container
identifiers for compatibility.

Version `0.1.13` updates the app icon. The original artwork is in `assets/branding/app-icon/`.

Version `0.1.14` adds Compatible and Strong ZIP extraction to Unlock, including unencrypted ZIPs.

Version `0.1.15` adds OrbiZip as an alternate ZIP handler on macOS and fixes the Stored help text.

## Validation Already Completed

- `npm run build`
- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` (12 tests passed)
- `npm run tauri:build -- --bundles app`
- macOS lists OrbiZip in ZIP Open With with Archive Utility still the default. Test ZIPs opened
  directly in Unlock on cold launch and while OrbiZip was running.
- Browser checks for Unlock selection, password feedback, and results at 920x680 and 720x560
- Browser checks for default protection, blank and mismatched passwords, unencrypted ZIP requests,
  Secure Container preset selection, and layout at 920x680, 720x560, and 360x700
- Prior dark-mode validation includes Light and Dark at both desktop sizes and persistence checks
  for System, Light, and Dark selections

## Unresolved State

- Public distribution preparation is tracked in `NEXT_STEPS.md`.

## Immediate Next Step

Use `NEXT_STEPS.md` for planned follow-up work.

## Next-Agent Instruction

Check Git status at the start of a session for changes made after this baseline.
