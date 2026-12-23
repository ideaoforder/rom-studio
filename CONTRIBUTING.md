# Adding a game

ROM Studio supports a game through a **profile**: a JSON description of where the game keeps its art, colours and rules. Everything else is shared. A profile holds only offsets, tile numbers and labels. It never holds the game's bytes. The page reads those from the ROM the player opens.

## Ground rules

- **Never commit anything from a game.** That means no ROMs (`*.nes`, `*.sfc`, `*.smc`), no graphics, music or decoded data, and no disassembly. `.gitignore` covers the usual files. Generators read *your* ROM at build time (an env var such as `SMW_ROM`). If you used a public disassembly, link to it from your generator's README.
- **Fingerprint one exact ROM.** Give the size plus a few `check` byte runs that only that revision has. Another revision or region gets its own profile.
- **Prove it in an emulator.** Every supported game has a test that builds through the browser, checks that the Ruby CLI makes the same bytes, reopens the project, then boots the built ROM and confirms that the edits reach the running game.

## Where things live

```
index.html              landing page: the game shelf and the "insert cartridge" slot (add your game to GAMES there)
nes.html                NES editor (one page; NES profiles are inline consts, written by dev/gen_<game>/build_profile.py)
snes/index.html         SNES editor: markup
snes/app.js             SNES editor: UI and state (tiles, colours, mechanics)
snes/lib/*.js           SNES formats: lz2.js (Nintendo LZ2), clz.js (Capcom LZ), tiles.js (planar 2/3/4/8 bpp), color.js (BGR555), rom.js (LoROM/HiROM, build)
snes/profiles/<game>.js one file per SNES game: window.SNES_PROFILES.push({...})
lib/files.js            zip/unzip, IPS, CRC32, PNG (shared)
lib/mechanics.js        mechanics knobs -> byte patches (shared)
tools/smb_patcher.rb    NES command-line build (byte-identical to the NES page)
tools/snes_build.rb     SNES command-line build (byte-identical to the SNES page)
n64/index.html, app.js  N64 editor (colour slots + presets)
n64/lib/rom.js          N64 formats: byte order (.z64/.v64/.n64), MIO0, CIC-6102 boot checksum, build
n64/profiles/<game>.js  one file per N64 game: window.N64_PROFILES.push({...})
tools/n64_build.rb      N64 command-line build (byte-identical to the N64 page)
dev/gen_<game>/         a generator per game: reads your ROM (+ emulator captures), writes the profile
dev/snes/               SNES dev helpers: emu.py (stable-retro), lz2.py, clz.py, tiles.py, render.py
dev/test_<game>*.py     checks (dev/run_all.sh runs them for every ROM you've set)
```

## SNES profiles (`snes-profile/1`)

```js
window.SNES_PROFILES.push({
  format: "snes-profile/1", id: "smw", game: "Super Mario World (USA)",
  rom: { size: 524288, map: "lorom", checksum: 0x7FDC,           // file offset of the header checksum complement (optional)
         check: [[0x7FC0, "5355504552..."], ...] },               // [file offset, hex] runs that must match
  gfx: { codec: "lz2",                                            // "lz2" (big-endian copy offsets) or "lz1" (little-endian)
         region: [0x40000, 0x5FD0D],                              // where the files may be repacked
         files: [{ id: "GFX32", bpp: 4, at: 0x40000,              // file offset of the compressed data
                   ptrs: [[0x38D8, "word"], ...],                  // where the game keeps its address: lo | hi | bank | word | long
                   max_end: 0x47FFF }, ...] },                     // optional: must end before this offset
  palettes: [{ label: "Mario", colors: [null, 0x2BFA, ...],       // per colour index: the ROM offset it's loaded from (null = set by code)
               seen: [null, null, ...] }],                         // for null entries: the colour the game showed (display only)
  objects: [{ name: "Mario (small)", group: "Mario & Luigi", category: "sprites" /* or "blocks" */,
              frames: [{ name: "pose 00", bg: "7FDD",              // backdrop colour (BGR555 hex)
                         w: 256, h: 224,                           // optional fixed size (screens); otherwise the parts' bounds
                         parts: [[fileIndex, tile, x, y, paletteIndex, flags]] }] }],   // flags: 1 h-flip, 2 v-flip, 4 colours 8-15
  mechanics: [...], mechanics_presets: { "Easy": { ... } },
});
```

- **Parts are 8×8 tiles.** List them front to back, the way the PPU draws lower OAM entries on top. Split 16×16 sprites into four parts the way the hardware does (flips swap the quarters).
- **Tiles are shared.** An edit is keyed by `(file, tile)`, so every frame and object that uses a tile changes with it.
- **Colours are keyed by ROM offset.** An offset used by several palettes changes everywhere at once.
- **Building.** Each edited file is re-encoded. If every edited file still fits in its old space, it's written in place. Otherwise every file in `gfx.files` is re-encoded, packed one after another in `region` (in list order), and its `ptrs` are rewritten. The encoder in `snes/lib/lz2.js` is greedy and deterministic, and `tools/snes_build.rb` and `dev/snes/lz2.py` mirror it exactly. On Super Mario World it beats Nintendo's packing by about 6.5 KB, which is the room edits have to grow into.
- **Codecs** (`codec` on the profile, or per file): `lz2`/`lz1` (Nintendo), `clz` (Capcom LZ; the file needs `unpacked`, its size) and `raw` (uncompressed art edited in place; the file needs `len`). Maps: `lorom` and `hirom`. A new codec goes in `snes/lib/`, `tools/snes_build.rb` and `dev/snes/` together, with a parity check like the one in `dev/test_mm7.py`.

### Finding the data: capture, then map back

`dev/gen_smw/` shows a method that should carry over to other SNES games:

1. Drive the game in `dev/snes/emu.py`, which wraps stable-retro's Snes9x core. It reads RAM, VRAM, CGRAM and OAM from save states, and writes RAM into them. To reach content, poke RAM or patch a *scratch copy* of the ROM, for example forcing a level number or a pose.
2. Group OAM entries per object. In SMW, each sprite slot's OAM index is at `$15EA,x`.
3. Map every VRAM tile back to its source by matching bytes against every decoded graphics file (`provenance_index`). Map every colour back with a model of the game's palette loader, and check it against CGRAM.
4. Write the profile from the mapped parts.

Because frames come from what the game actually drew, they're right by construction, and the test proves the round trip.

## N64 profiles (`n64-profile/1`)

```js
window.N64_PROFILES.push({
  format: "n64-profile/1", id: "sm64", game: "Super Mario 64 (USA)",
  rom: { size: 0x800000, grow_to: 0x1000000,                      // edited builds grow to this size
         check: [[0x10, "635A2BFF8B022326"], ...] },               // [offset, hex] runs in the big-endian (.z64) ROM
  segments: [{ id: "mario", label: "Mario's model",
               mio0: 0x114750,                                    // the MIO0-compressed data
               seg: 4, load: 0x2ABCA0,                            // segment number, and the 12-byte level script command that loads it
               to: 0x800000 }],                                   // where the edited copy goes, uncompressed
  colors: [{ id: "cap", label: "Cap & shirt", seg: "mario", at: 0x18 }],   // a Lights1 struct in the unpacked segment
  presets: { "Green (Luigi)": { cap: "00A000" } },               // main colours; shadows are half of each
  textures: [{ id: "emblem", label: "Cap emblem", seg: "mario", at: 0x1890, w: 32, h: 32 }],   // RGBA16 pictures in a segment
  tints: [{ id: "hair", slot: "hair", textures: ["moustache"], pick: "opaque" },  // pictures that follow a colour slot,
          { id: "eyes", label: "Eyes", textures: ["eyes"], pick: "blue" }],      // or get a colour row of their own (page only)
  abilities: [                                                  // code changes: ROM offsets of instructions whose low 16 bits change
    { id: "jump", label: "Jump height", kind: "choice", default: "normal",
      options: [{ id: "higher", label: "Higher", scale: 1.1 }],
      floats: [{ at: 0xD734, base: 42 }] },                        // a lui loading a float: the top half of base × scale (÷ with divide: true)
    { id: "lives", kind: "number", default: 4, min: 1, max: 99, ints: [{ at: 0x10018 }] },        // an addiu/li immediate
    { id: "endless", kind: "toggle", default: false, ints: [{ at: 0x14CA4, on: 0, off: 0xFFFF }],   // ints: a halfword at at + 2
      bytes: [{ at: 0xEB5F6, on: 1, off: 3 }], hint: "shown when on",                          // bytes: one byte at at
      patches: [{ at: 0x8A28, on: "00000000", off: "E5040054" }] },                              // patches: any bytes, as hex
    // a choice can also write a halfword immediate per option: ints: [{ at }], options: [{ id, label, value }]
  ],
  hat: { seg: "mario", caps: [0x040116F8], emblems: [0x040112B0], emblemLift: 5,  // the cap lists a hat replaces; emblem patches that move onto it
         fold: { axis: 1, max: 88 },                                // cap vertices past this fold back (the cap stays under)
         lights: { under: 0x78, hat: 0x18 },                        // Lights1 offsets: the leftover cap, the hat
         spare: [[0x4890, 0x7890]],                                 // room in the segment the game never uses
         frame: { center: [117, -2], up: [..], fwd: [..] }, tuck: { from: 10, ramp: 40, u: 0.45, r: 0.72 },  // the hat frame; squash the leftover cap
         size: { min: 0.8, max: 1.3 },                              // Size slider: scales the whole hat
         wings: [0x127D58] },                                       // ROM offsets of s16 x,y,z that move to the hat's anchor
  // hats: [{ id, label, wings: [x, y, z], emblem: [x, y, z], batches: [{ v: "<Vtx hex, up to 16>", t: [a, b, c, ...] }] }], generated (dev/gen_hats.rb)
  preview: { segments: { "04": "mario", "17": 0x1279B0 },         // segment number -> a profile segment id, or a raw ROM offset
             geo: 0x17002CE0,                                     // the geo layout to draw (segmented address)
             anim: { table: 0x4EC000, index: 0xC3, frame: 0 } },  // the pose: an animation table entry and frame
});
```

- **Colours are Lights1 structs.** 3D models are shaded, not palette-indexed: each part has an ambient ("shadow") colour and a light ("main") colour, each stored twice (`at`+0/+4 and `at`+8/+12).
- **Building never recompresses.** An edited segment is unpacked, patched and stored raw at `to`; its `LOAD_MIO0` command (`0x18`) becomes `LOAD_RAW` (`0x17`) with the new start and end. The boot checksum (CIC-6102, over 0x1000–0x101000) is recomputed. With no edits the build is the original ROM.
- **Abilities are measured, not assumed.** `dev/n64harness` runs the ROM on libmupen64plus with scripted controller input and prints RAM every frame (`run.py` wraps it). `test_sm64.py` drives Mario into the castle grounds and measures jump height, air time, run speed and lives on builds made by the page's own code. Find the instruction in the decomp, search the code for it (ROM 0x1000 = RAM 0x80246000), patch, measure.
- **Find offsets in the decompilation.** Where a game has one (n64decomp, zeldaret), its asset sources say what each struct is, and its build proves the offsets. Link it from the profile; don't copy from it.

## NES profiles (`nes-sprite-profile/1`)

These are documented per game in [HANDOFF.md](HANDOFF.md): CHR-ROM banks, CHR-RAM areas (raw or compressed), `chr_link_sets`, palettes and objects. The NES profiles still live inline in `index.html`. Each generator rewrites only its own `const <GAME>_PROFILE = …;` line.

## Mechanics knobs (both editors)

| kind | fields | what it writes |
|---|---|---|
| `toggle` | `patches: [{offset, hex}]` | the patches when on |
| `number` | `offset`, `also`, `min`, `max`, `bias` | the byte = shown value + bias, at `offset` and every `also` |
| `choice` | `offset`, `options: [{value, label}]` | the chosen value |
| `choice` (patch set) | `options: [{value, label, patches}]` | the chosen option's patches |
| `percent` | `values`, `bytes: [{offset, n, mode, signed, min, max, skip}]`, `words: [{lo, hi, mode, signed}]` | the ROM's own values scaled (`mul`, `div`, `sqrt`) |

Any knob can have `install` patches (for example a hook in free space). They're written first, whenever the knob is away from its default (for a toggle, when it's on), so knobs can share one hook and each write its own byte. Put a `help` sentence on every knob, written for a kid: what changes in the game. `section` starts a new heading.

## Checks

Copy the nearest test (`dev/test_smw.py` and `dev/test_smw_mech.py` for SNES), point it at your ROM's env var, and add it to `dev/run_all.sh`. A good test:

- paints a few tiles and a colour through the page, downloads, and runs the Ruby build, which must produce the same bytes;
- reopens the downloaded project and downloads it again, which must give an identical zip;
- boots the built ROM and finds the edits in the game's own memory (WRAM, VRAM or CGRAM);
- measures each mechanic in play (a jump's height, surviving a hit, lives after a fall).
