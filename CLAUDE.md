# rom-studio

Read `HANDOFF.md` first: it covers what this is, the architecture of `nes.html`, ROM facts, how changes are verified, and what's next.

- `index.html` is the landing page (game shelf + "insert cartridge", which hands the ROM to an editor through `lib/handoff.js`); `nes.html` is the NES app; `snes/` is the SNES app (`snes/index.html` + `app.js`, format code in `snes/lib/`, one profile per game in `snes/profiles/`). `n64/` is the N64 app (same layout as `snes/`: `index.html` + `app.js`, `lib/rom.js`, `profiles/`). `lib/` has helpers they all share.
- `tools/` is the Ruby CLI; `build` (NES `smb_patcher.rb`, SNES `snes_build.rb`, N64 `n64_build.rb`) must stay byte-identical with the browser's output.
- Never commit ROMs (`*.nes`), IPS patches, or disassembly; `.gitignore` covers the first three. Same for SNES ROMs (`*.sfc`, `*.smc`), N64 ROMs (`*.z64`, `*.v64`, `*.n64`) and decoded graphics.
