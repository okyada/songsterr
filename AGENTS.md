# Repository maintenance instructions

- Before changing behavior, read `DESIGN.md` and preserve its documented invariants unless the requested change explicitly replaces them.
- Any change to storage fields, Songsterr extraction, update detection, permissions, runtime messages, notifications, or UI behavior must update the corresponding section of `DESIGN.md` in the same change.
- Update `README.md` whenever installation steps, user-visible behavior, limitations, or troubleshooting change.
- For a release-level feature or bug fix, keep `manifest.json`, the version line in `README.md`, and the target version in `DESIGN.md` synchronized.
- Run the static checks documented in `DESIGN.md` after JavaScript or manifest changes.
- Keep the documented limitation explicit: some publication dates are only available after Songsterr renders the individual song page.

