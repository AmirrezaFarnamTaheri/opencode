# OpenCode (Rune) (`apps/desktop`)

- `cargo run -p opencode-desktop -- --live` runs against a local OpenCode server (`http://127.0.0.1:4096` or `~/.config/opencode/service.json`; override with `--server URL` or `OPENCODE_SERVER_URL`).
- For fast local iteration (`scripts/dev-fast.sh` / `pwsh scripts/dev-fast.ps1` with Psychoscript JS `--plugin-hot`), see [`docs/fast-builds.md`](../../docs/fast-builds.md).
- `apps/desktop/scripts/dev.sh` builds (dev profile with optimized dependencies; `--release` for release), installs `~/Applications/OpenCode (Rune).app`, and relaunches it with `--live` when the binary changes.
- `cargo run -p opencode-desktop -- --fixture apps/desktop/assets/fixture.json --scene session` runs offline against the bundled fixture.

## Ghostty on Windows x64

If Zig reports `LibCStdLibHeaderNotFound` with Visual Studio Build Tools and
the Windows SDK installed, start an x64 Visual Studio developer shell. On
machines whose Build Tools installation lacks the metadata Zig searches, its
legacy discovery path can point directly at the installed headers and libraries.
Run the helper from `packages/desktop` in the developer shell.

```powershell
pwsh -File scripts/build-windows-x64.ps1
```

The helper temporarily points Zig at the installed MSVC toolchain and removes
the junctions on exit. Ghostty's standalone C translator uses native discovery
even when Zig's compiler is configured with `ZIG_LIBC`.

If a Windows accessibility client triggers the pinned Rune revision's
`walk_cached sticky_nodes` debug assertion in the Export menu, pass
`-RuneAccessibilityWorkaround` to the helper. This uses release assertion
behavior for `rune-runtime-a11y` only. The underlying Rune issue remains open.

## Shared parts

Use these; don't draw your own. When one lacks what you need, extend it in its module (and its story), never a local copy beside your feature.

| Need | Use (`opencode_ui::popover`, re-exported as `crate::popover` via `src/shell/menus/popover/`) |
|---|---|
| A menu, picker or popover | `popover`: `surface`, `place`, `scrim`, `search_row`, `List` (group headers), `option` (`Opt`), `nav` for the keys. Looks: `MENU` (actions, short choices) and `LIST` (long lists with search). |
| A popover opening and closing | `popover::place` gives it the ⌥⇧⌘K Popover knobs' entrance and exit; commits that open or close one call `popover::motion::opening` / `closing`. Story: Popover › Open and close. |
| A lit row (pointer or keys) | `popover::lit` (`p.row_active`) |
| A group's title | `popover::group_header` |
| Keycaps / a shortcut at a row's end | `opencode_ui::keycap::{cap, chord, chord_width}` (`Size::Md` 18×18 / `Size::Sm` 15×15, `Tone::Row` / `Selected` / `Quiet`) |
