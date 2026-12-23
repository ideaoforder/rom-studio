# ROM Studio: handoff

Where this project stands and how to pick it up in an IDE. Written 2026-10-20 at the end of a long Claude session (Mark + son, SMB reskin).

## What it is

- `index.html`: the landing page. Cards for each game (cartridges drawn in SVG, no game art) and an "insert cartridge" slot: it unzips if needed, matches the ROM's CRC32 (without the iNES/copier header) against `GAMES`, stores it with `lib/handoff.js` (IndexedDB, same origin) and opens the editor, which takes it on boot.
- `nes.html`: the whole NES app ("SMB Skin Bench"), one self-contained page. Tabs: **Player** (rig-posed body parts → 28 game frames), **Enemies & items**, **Blocks**, **Sounds** (18 SFX), **Music** (12 songs). Bring your own *Super Mario Bros. (World)* ROM (40,976 bytes); nothing from the game is in the repo.
- `tools/smb_patcher.rb` + `tools/smb_rig.rb`: Ruby (stdlib only) CLI: `dump` / `pose` / `build` / `parts` / `colors`. `build config.json` rebuilds the exact same ROM as the browser from a downloaded project zip (verified byte-identical in every feature).
- `tools/sprite_capture.lua`: Mesen 2 script that logs OAM/CHR to `capture.jsonl` (for Mega Man 6, see Next).
- Hosted on GitHub Pages (`ideaoforder.github.io/rom-studio`) for the kids' iPads. Also published as a private Claude artifact, but **the Claude desktop artifact panel does not persist localStorage**, so autosave doesn't work there. Pages does.

## Architecture (nes.html)

Global state `S`: `rig, parts, palettes, names, rom, profile, objs, chrEdits, spritePals, palEdited, sfxEdits, music, musicEdited, ov{sel, area, variant, clip, slot, slotId, cat}, tab`. `snap()` / `restore()` / `persist()` (localStorage key `smb-skin-bench-v1`), undo/redo stacks of snaps.

- **Player mode** (`S.playerMode`, SMB only, saved in `snap()` and as `config.player`): `"original"` (the default) keeps the game's Mario & Luigi as the first Sprites object (`player: true`, built from `ROWS`/`TABLE`, palettes `player.mario/luigi/fire` at `$05E8/$05EC/$05F0`), painted like any other object; the Player tab is hidden and no rig is written. `"custom"` is the rig below: the Player tab shows, the player object is left out (`loadProfile`), `buildPlayerInto` writes the rig's tiles, palettes and names, rig tiles win over `chrEdits` (`tileAt`, `buildRom`) and the `player.*` palettes aren't exported. `setPlayerMode()` switches (both sides kept); the Mario object's facts has "Make your own character instead", the Player tab "Use the game's Mario & Luigi", and a Minecraft skin switches to custom. Saves, snapshots and projects from before the choice have a rig and no mode, so they load as custom (and build byte-identically).
- **Player (custom):** `S.rig` (YAML, js-yaml from cdnjs) + `S.parts` → `renderPose` → `compute()` → `S.derived.{raw, game, report, tiles}`. Shared 8×8 tiles: the first pose in the rig wins; `report[frame].forced` = the badges.
- **Profile-driven objects:** `SMB_PROFILE` (`nes-sprite-profile/1`): objects with frames as tile tokens (`"7C"`, `"7Ch"`, `"7Cv"`, `"."`), `cols`, optional per-tile palettes (`*` = cycling), clips, `category` (`objects` | `blocks`), per-object `chr_offset`. Palettes are by file offset with optional `count` and `rotate`. `loadProfile` → `S.objs`; painting writes `S.chrEdits[fileOffset]` (8×8 index grids), so shared tiles propagate.
- **Blocks:** 30 metatile-derived objects at BG CHR (`chr_offset` 0x9010). Tile $24 (sky) is locked. Palettes are `{area}.bg0–bg3` and `{area}.sky`, plus `shimmer` (6 colors at 0x9D3; it overwrites bg3 color 1 every 8 frames).
- **Sounds:** SFX are 6502 code with immediates; `SFX_KNOBS` / `SFX_TABLES` with `nz` flags (bytes the code branches on must stay nonzero). Exported as `byte_patches`.
- **Music:** a JS 6502 emulator runs the real SoundEngine ($F2D0), plus a 2A03 synth (`renderApu`). `decodeMusic` → patterns → `compileMusic` (stream sharing, 46 pack orders) into the 1,523-byte region $F90D–$FEFF. Exported as `byte_ranges` + `music.json`.
- **Mechanics** (`profile.mechanics`, tab `#viewMech`): knobs are `toggle` (hex patches), `percent` (scale ROM bytes `bytes:[{offset,n,mode:mul|div|sqrt,signed,min,max,skip}]` or 16-bit `words:[{lo,hi,mode}]`; `max_value` = set to max) and `number`. `mechPatches()` derives byte edits from the ROM's own values; saved as `config.mechanics` and as `byte_patches` labeled `mechanics` (Ruby applies them; reopen rebuilds from `config.mechanics`). Presets in `mechanics_presets`.
  - SMB: invincible `0x593C` A9 01 EA (InjurePlayer's timer check always "still invincible"); infinite lives `0x11E9` AD 5A 07 (DEC→LDA keeps the BPL); flap `0x34A2` EA EA (mid-air jumps allowed via the swim path); jump = JumpMForceData `0x3434`×5 ÷ factor; gravity = FallMForceData `0x343B`×5; speed = MaxRight/Left `0x3453`/`0x3450`; grip = FrictionData `0x3457`; Bowser HP operand `0x457C`.
  - MM3: invincible = RTS at check_player_hit (`0x380A7`); ammo = weapon_cost `0x3DF2B`×12 → 0; power = 9 damage tables `0x14110` (bank 0A $A100, 256 each, skip 0/$58, max 28); speed = 5 walk sites ($014C) + slide ($0280) in bank 1E; jump = $04E5 at `0x3CEC4/0x3CEC9` (×√h); gravity = `$40` at `0x3C8FA`, `0x3CD5C`, `0x606A` (player only; enemies use $55).
  - MM3 weapons (bank 1E unless noted): per-weapon damage tables (bank 0A: buster $A100, needle $A200, magnet $A300, gemini $A400, hard $A500, top $A600, snake $A700, spark $A800, shadow $A900; Rush uses buster's), `weapon_max_shots` $D33D (slots 1–3, shots spawn top slot down), `weapon_cost` $DF1B, `weapon_fire_sound` $D349, shared launch speed $0400 at init_weapon ($D151/$D156 = $0400), Search Snake $D2BA/$D2BF, $D2C4/$D2C9 + crawl bank 1C $89DC/$89E4, Shadow Blade aimed $D2E2/$D2E7, Gemini bounce bank 1C $88D9/$88E1, Magnet/Hard Knuckle steering ADC #$20 at bank 1C $8857/$8979, enemy target boxes for shots `hitbox_weapon_heights/widths` bank 1F $FC03 (64 bytes). Shot sprites = `weapon_OAM_ID` $D323 + anims in each weapon's main routine, drawn from the weapon's $EB bank (`$A634[w]` in bank 2).
  - Percent knobs compound (`cur()` = earlier knob's result), toggles apply last.
  - Verified in cynes by `dev/test_mechanics.py`: jump px, top speed, accel frames, flap rise, surviving the first goomba / keeping lives, MM3 jump/walk/health/ammo, one-hit tables, Ruby parity + round trip.
- **Start over / Snapshots** (header): `startOver()` clears the current game's edits (SMB also resets to the sample character; Undo restores). Snapshots are `{name, game, when, state: snap()}` in localStorage `rom-studio-snapshots` (max 30); restoring goes through `restoreBackup()`, which switches games if needed; each can be downloaded as a backup JSON that Open project reads.
- **Tile inspector** (right panel, `TZ`): hovering a frame shows a 3×3-tile zoom around that tile; the **Tile** tool (T, default on the Blocks tab) pins it, and painting there calls the same `setObjPixel` as the frames. ◀ ▶ step through a frame's tiles.
- **Export:** `downloadProject()` → zip of `parts.png/json`, `rig.yml`, `objects.png/json`, `profile.json`, `config.json`, `music.json`, `original.nes` (untouched input), `{name}.nes/.ips`. **Download** first asks for a name (`#dlDlg`): it defaults to `S.projectName` (the current snapshot's name, an opened project's `config.name`, or the last download name), else `{game}-hack` (`super-mario-bros-hack`, `mega-man-3-hack`). `fileSafe()` makes it the zip, ROM and IPS base name. Each piece is built in `tryPart()`. On failure it still saves, with `backup.json` inside; total failure opens the rescue dialog (`#rescueDlg`: save or copy `smb-skin-backup/1` JSON). **Open project…** accepts zips, backup JSON, or the raw `snap()` JSON.
- **PNG output:** `canvasPng()` uses `toBlob`, falling back to `encodePng()` (stored zlib), because some views return null from `toBlob`. That was the 2026-10-20 download bug.

## Supported games

`BUILTIN_PROFILES = [SMB_PROFILE, MM3_PROFILE, SMB2_PROFILE, CONTRA_PROFILE, CV_PROFILE]`. Opening a ROM picks the profile whose `rom.size` + `rom.check` match (asks for a second open if unsaved edits would be cleared). The autosave remembers which game it belongs to (`snap().game`).

### Mega Man 3 (USA), MMC3, 256 KB PRG + 128 KB CHR-ROM

- Sprite renderer at $1FF13B: OAM/anim ID ($05C0,x) → bank $1A (<$80) or $1B, anim ptr lo/hi at $8000/$8080 → `[last, duration, frame ids…]`; frame ptr at $8100/$8200 → `[count|$80 = offsets in bank $14 else $19, offset-table index (+1 when facing flips), (tile, attr)…]`; offsets ptr at $BE00/$BF00 (minus 2) → `(dy, dx)` pairs. Facing = $0580,x bit 6 (EOR attr $40, index +1).
- Sprite CHR: MMC3 R2–R5 from RAM $EA–$ED (1 KB banks at $1000/$1400/$1800/$1C00). $EA = 0, $EB = per-weapon Mega Man bank (`$A634[$A0]`: 1,2,7,3,1,7,1,4,6,2,6,3), $EC = stage bank whose first 32 tiles are shared Mega Man extras (17 banks carry identical copies).
- Profile: one "Mega Man" object, 25 frames from anims $01–$14 as free-placed `sprites: [tile, dx, dy, palette]`, `chr_banks: [0, 1, 0x0A, 0]`, palette 0 = body (`body.N` = `$A641 + 4N` per weapon, `body.0` also mirrored at `$C898+1`), palette 1 = `face` (`$C898+5`). `chr_links` make the per-weapon / per-stage copies follow edits (JS `chrEditsWithLinks()`, Ruby `links` in objects.json).
- **Copy colors:** an object can list `color_match: [{label, palette}]`. The palette panel then shows a "Copy colors from …" button that copies that palette into the object's own (`renderColorMatch`). MM3 pairs each weapon's `body.N` with its boss's `set.XX.2` both ways; Top Man copies `body.5` (Top Spin has no shot object). Weapon and boss colors are separate in the ROM, so copying is the only link between them.
- Verified: profile frames == the ROM tables; the model matched the running game's OAM (cynes emulator) on 232/260 recorded frames (misses = frame-timing); recolored + repainted build boots to gameplay with the new palette in RAM. `dev/test_mm3.py` (needs `MM3_ROM`, optional `pip install cynes`).
- Weapon index → name (confirmed by Mark in play): 0 Mega Buster, 1 Gemini, 2 Needle, 3 Hard, 4 Magnet, 5 Top, 6 Snake, 7 Rush Coil, 8 Spark, 9 Rush Marine, 10 Shadow, 11 Rush Jet (9 and 11 per the disassembly's Rush checks).
- **Bosses** (8 robot masters): during fights ($5A set, slot ≥ $10) sprite tables come from PRG bank **$15**, not $1A/$1B. Animations = initial OAM ID (`enemy_OAM_ID_g`, bank 0 $A300) + every `LDA #id / JSR reset_sprite_anim` in that boss's code region (banks 06/07). CHR + palettes from the boss room's sprite set.
- **Enemies/items**: stage enemy lists at stage bank $AB00 screen / $AC00 x / $AD00 y / $AE00 global ID. Area k covers `(AA40[k] & $1F) + 1` screens; its sprite set is `AA60[2k]` → bank 1 `$A200[2s]` = ($EC, $ED), sprite palettes 2/3 at `$A030 + 8s`. Names from the disassembly's `sprite_main_ptr_lo` labels; extra animations from each main routine's code (bank $1C/$1D). Same enemy elsewhere with other banks → `chr_alt` links. Checked in cynes: frames ~94% OAM match (rest timing), sprite sets 100%.
- **Blocks**: stage bank layout — screen list `$AA00[i]` → 64-byte screen at `$AF00 + id*64` (row-major 8×8 of 32×32 blocks) → `$B700 + 4*block` (TL, TR, BL, BR metatiles) → metatile tiles `$BB00/$BC00/$BD00/$BE00 + m`, palette+collision `$BF00 + m` (low 2 bits = palette). BG CHR = 2 KB banks `$AA80/$AA81`; BG palettes (area 0) at `$AA82 + 20*AA61`. Each stage object has the stage's first screen and a sheet of every metatile its screens use.
- **Rush** (group "Rush": Rush Coil, Rush Marine, Rush Jet), built by `dev/gen_mm3/rush.py` (`MM3_ROM=… WRITE_HTML=1 python3 rush.py` rewrites just those three objects in `MM3_PROFILE`, after the weapons). `init_rush` ($1ED1A6) puts him in slot 1 with anim $13 (the shared teleport beam, tiles $33–$37) and main $80. On landing, bank $1C $86CA sets main $81 and anim `[$D8, $D9, $D7][($A0 − 7) / 2]` (table at $1C:8718): Coil $D8 = frames $0F sit / $10 spring, Marine $D9 = $94, Jet $D7 = $0D/$0E (5 frames each). Marine only lands where `$41 == $80` (water) — the `BNE` at $1C:86FA — otherwise he teleports away. His art is tiles $70–$7F of the weapon's $EB bank (Coil 4, Marine 2, Jet 3); nothing else uses them. Palette 0 = `body.N` (so he shares Mega Man's colors for that weapon), 1 = `face`. Tile $70 is byte-identical in banks 2 and 3, so `chr_links` makes Marine's and Jet's copies follow each other. The three objects `color_match` each other's body palettes. When Mega Man rides Jet/Marine the game can set *his* slot-0 anim to $D7–$D9 (checks at $D1A9, $D6BB, $D750, $FBA3); same frames, so nothing extra to edit.
- Verified (`dev/test_mm3_rush.py`): frames == ROM tables; paint + recolor → JS == Ruby, only Coil's bank changes, reopen round trip; in cynes on the built ROM, picking Rush Coil from the pause menu (`$A1` = cursor, then unpause) loads bank 4 + the new colors, and his OAM goes teleport → sit → spring when Mega Man lands on him; Jet flickers $0D/$0E every 5 frames; Marine draws $94 (water check NOPed in a scratch copy only).
- Not yet: Doc Robot / Wily bosses, weapon-specific Mega Man poses, later-area BG palettes/CHR swaps, sounds/music.

- **Start powered up:** SMB `start` is a `choice` knob with no `offset`; each option carries `patches` (applied with the toggles). Big/Fire rewrite PrimaryGameSetup ($9061: `LDA #st; STA PlayerStatus; STA FetchNewGameTimerFlag`, size is already 0 = big from the memory clear) and ContinueGame ($9267: `LDX #st; STX PlayerStatus … STA PlayerSize` with A=0), so every life starts that way. MM3 `allweapons` replaces the new-game `LDA #$9C; STA $A9` (Rush Coil) at $1EC8F7 with `JSR $CCED`, the game's own unused routine that fills $A2–$AD with $9C. The lives byte at $C8FC stays put.

- **Air jumps** (`airjump` choice, both games; replaces SMB's old `flap` toggle, which `legacy` maps to 2). Free space was the hard part:
  - SMB Double: ProcJumping ($B48B–$B49F) is rewritten in place. The on-ground check is dropped, the swim rules are kept, and non-swimming jumps `JSR $92AA`. That is the residual DoNothing1, now `LDA $EE; INC $EE; LSR A; RTS`, which allows a jump while $EE < 2. Landing calls `JSR $F2CA` (6 unused bytes before SoundEngine) in place of `STA StompChainCounter`, which does that store plus `STA $EE`. It runs on every grounded frame. RAM $EE is otherwise unused. The ground jump counts as 1, so walking off a ledge gives 2 air jumps. Unlimited = the old flap NOPs.
  - MM3: the air state's `JSR $D355` at $D0CC becomes `JSR $F0D9` (the space of a controller-2 debug pit bounce, disabled at $F0BE). On a new A press with $7F == 0 it sets `$7F` and jumps to $CEC0 (the space of the controller-2 debug super jump), which loads the speed from the normal jump's own operands ($CEB4/$CEB9), so it follows Jump height. The state-0 pointer ($CD9A/$CDB0) goes to a wrapper at $F0E9, `STY $7F; JMP $CE36` (Y = state = 0), to reset on the ground. The jump entry $CEAD clears bit 7 of $14 (`ASL $14; LSR $14`), so the ground-jump frame can't also air-jump. Unlimited skips the `INC $7F`.

- **Aim the Mega Buster** (`aim` toggle, MM3). The buster borrows Shadow Blade's code, which already throws in the held direction.
  - The buster's init pointer ($D303/$D30F) goes to `init_shadow_blade`, and its main ID ($D32F) becomes $88 (`main_shadow_blade`, which moves by `$04A0` bits: 1 right, 2 left, 4 down, 8 up). The pellet OAM, sound, damage and shot count still come from the buster, because they key on `$A0`.
  - The blade's direction mask `AND #$0B` becomes `#$0F`, so down is allowed. That means Shadow Blade can be thrown down too.
  - The blade's return timer (`LDA #$14 / STA $0500,y` at $D2EB) becomes `JSR $F150`. That routine sets it only when `$A0` isn't 0, so buster shots never turn back. $F150 is the space of a controller-2 slow-motion debug check at $F14D, skipped with `JMP $F15F`.
  - Aimed shots start from Mega Man's middle (the blade's spawn point), and he keeps the forward shooting pose.
  - Shot speed now also scales the blade init's Y speed ($D2E2/$D2E7), so aimed shots stay as fast as straight ones.
  - Checked by `test_mechanics.py`: ±12 px over 3 frames in each direction, Shadow Blade unchanged, and 18 at 150%.

- **Weapon strength, rapid fire, more shots** (MM3, "Weapons" section/table; preset "Bass buster" = rapid Buster + Needle, fast, 5 shots, ½ strength).
  - **Strength** (`wN.str`: 0 full, 1 ½, 2 ¼). The damage routine (bank 1C, bank 0A at $A000) subtracts at $81C6 `SEC; SBC ($00),Y`; that becomes `JSR $BFC0`, a hook in bank 0A's empty tail ($BFC0–$BFFF; every table there ends by $BFBF). It shifts the damage right by `$BFF0[$A0]` and keeps the dropped bits in `$07F0` (one carry for all weapons), so ½ of 1 lands every second hit. Uses RAM $07F0–$07F3 (untouched in all 8 stages). Returns `A = HP − damage` with the SBC's flags, X = slot and Y = `$0320,X` as before. The other `SBC ($00),Y` at $8289 is Top Spin's own energy drain; left alone.
  - **Rapid fire** (`rapid`, `rapidrate`). The game already auto-fires the Needle Cannon: $CD6A (bank 1E) adds `$20` to `$1F` each frame B is held (reset to `$E0` on release) and on the wrap to 0 sets the B bit of new presses `$14` if `$A0 == 2`. Buster + Needle: `CMP #$02` → `AND #$FD`. Every weapon: the `BNE` at $CD83 → NOPs. Speed: 4 frames = init `$C0`, add `$40`; 16 = `$F0`, `$10`.
  - **Shots on screen up to 5** (`wN.shots`, which now carry `default` = the ROM value and an `install`). The fire routine ($D0DA) already searches slots max..1. Weapon-vs-enemy collision ($FB7B, the only one; every caller JSRs it) checked only slots 3..1: it now starts at 5 (`$FB86`). Slot 4 is Mega Man's slide/landing dust (hard-coded at $D047, $D3CB, $D6D1, object type 0), which would then hurt enemies, so $FB95 is rewritten to also skip type 0 (the anim checks $D7–$D9, Rush, become one `SBC #$D7; CMP #3` to make room). Weapons are type 1 or ≥ $80. A shot in slot 4 can be replaced by dust; explosions (type $10) can sit in any free slot, as in the original.
  - Checked by `test_mechanics.py` (enemy in slot 30 pinned 70 px ahead, shots moved onto it): 16 shots kill an 8-health enemy at full, leave 2–4 at ½, 4–6 at ¼; held B fires 30+ with 5 on screen; a slot-5 shot hits; dust doesn't.

## Super Mario Bros. 3 (USA, Rev 1 / PRG1)

`SMB3_PROFILE`: MMC3, 256 KB PRG + 128 KB CHR (393,232 bytes, the same size as Mega Man 3; detection checks `PowerUp_Palettes` and `Player_PUpRootPage`). Built by `dev/gen_smb3/` from the captainsouthbird/smb3 disassembly, read as text and matched against your ROM.

- **8×16 sprites, 1 KB banks.** `chr_banks` entries 0–3 are the two 2 KB BG banks (R0/R1), 4–7 the sprite banks R2–R5 (`PatTable_BankSel+2..5` at $071B–$071E). R3 = 4 (common items), R4/R5 per object (`ObjectGroup_PatTableSel`).
- **Players.** 7 objects, one per suit. `Player_Draw` builds a frame from `PFxx` (3×2 8×16 sprites, `$F1` = empty; bottom-left == bottom-middle means the right half mirrors the left). The $1000 page is `Player_PUpRootPage[suit] + Player_FramePageOff[frame]`, so a suit's frames span up to 4 pages: the object's `chr_banks` has extra entries 8–10 for pages 1–3, and those frames' tokens use `2xx`. Small and Frog share root $50; Big, Fire and Hammer share $54 (so they share most art). Colors: `pu.*` = `PowerUp_Palettes` (bank 8), Mario/Luigi for Small/Super/Raccoon, one set each for Fire/Frog/Tanooki/Hammer (+ the statue). The world map uses its own copies of these colors (`InitPals_Per_MapPUp`, not linked).
- **Enemies, items, bosses.** Captured by spawning each object ID in 1-1 (`cap_objects.py`): what the game actually draws, including objects with their own draw routines (bosses, Bros with their hammers, Lakitu). Behind-background sprites are dropped when an object also has normal ones (the pipe masks piranhas use). Palettes are per level tileset (`{tileset}.0–3` = `PalSet_*` sprite set 8, which 1-1 uses).
- **Level tiles.** One blocks object per tileset (13), every 16×16 tile from `Tile_Layout_TS*` grouped by palette, BG banks from `Level_BG_Pages1/2`. The animated half (R1, `PT2_Anim` $60/$62/$64/$66) is shown and painted at its first frame. Background palettes `{tileset}.bg0–3` are BG set 0.
- **Mechanics** (`mech.py`, checked by `dev/test_smb3_mech.py`):
  - **Invincible:** `Player_GetHurt` (bank 0) starts with `RTS`. Pits and lava still kill.
  - **Infinite lives:** `DEC Player_Lives,X` (bank 30, map return) becomes `LDA`.
  - **Lives at the start / start suit:** the new-game `LDA #4 / STA Player_Lives` and the two `LDA #0 / STA World_Map_Power` (bank 24); `Level_Initialize` copies the map power into `Player_Suit`.
  - **P-Wing levels:** the level-start check `LDA Map_Power_Disp / CMP #8 / BNE` loses its `BNE`, so every level starts with `Player_Power = $7F` and `Player_FlyTime = $FF` (only Raccoon/Tanooki can use it; other suits clear fly time on landing).
  - **Friction** (choice): the stopping (F) and skid (S) columns of `Player_XAccelMain`/`Player_XAccelPseudoFrac` (bank 8). Stopping averages `Main + Frac/256` a frame; it's scaled 1.5×/2×/3× but kept at or under 1.875, because at exactly 2 the speed bounces between +1 and −1 and never settles. Ice rows are untouched.
  - **Jump / gravity / speed:** `Player_RootJumpVel` (-$38, sqrt scaling); the mid-air `LDY #5` and `LDY #1` (rising with A held); `LDY #$18/$28/$38` (walk, run, full P) plus the $40 cap in `Player_ApplyXVelocity`.

## Super Mario Bros. 2 (USA, Rev 1 / PRG1)

`SMB2_PROFILE`: MMC3, 128 KB PRG + 128 KB CHR (262,160 bytes). It's built by `dev/gen_smb2/` from the Xkeeper0/smb2 disassembly, which rebuilds PRG1 byte for byte. PRG0 differs in 8,000+ bytes, so detection checks a PRG1-only byte run, and PRG0 is unsupported for now.

- **8×16 sprites.** A tile index N draws N on top and N+1 below. Odd N reads from the background pattern table. The profile spells a sprite as two 8×8 tokens, with odd-table tiles written as `100`–`1FF` (TOK now takes 3 hex digits). `chr_banks` has 8 entries covering $0000–$1FFF:
  - SpriteCHR1: the character bank, chosen by `CHRBank_CharacterSize`.
  - CHR2/3: common enemies, $08/$09.
  - CHR4: world enemies, from `CHRBank_WorldEnemies`.
  - BG1: world background, a 2 KB bank.
  - BG2: Animated1 ($18), a 2 KB bank.
- **Players.** 4 characters × big/small × 11 frames from `CharacterTiles_Walk1`, each a 2×2 grid of 8×16 sprites plus an "eyes" sprite in palette 1 (`CharacterEyeTiles`).
  - CurrentCharacter order is Mario 0, Princess 1, Toad 2, Luigi 3. The disassembly's eye comments swap Luigi and the Princess.
  - The eyes live in the animated BG banks, and `chr_links` keep all 8 copies in step.
  - Checked against live OAM over about 6,300 frames; the only mismatches were screen-edge wrap.
- **Enemies and items.** `EnemyTilemap1/2` groups. Size comes from `ObjectAttributeTable` (16x32, Horizontal, Mirrored). Palettes come from the types whose `EnemyAnimationTable` offset falls in the group. Birdo's are pink 3, red 1 and gray 2 (`Enemy_Birdo_Attributes`). The rocket is drawn by hand as 32×32, as `RenderSprite_Rocket` does.
- **Areas.** World 1–7, using each world's overworld sprite palettes (`World{n}SpritePalettes` + 1). The sky is the day background color. The underground and boss sets aren't exposed yet.
- **Bosses** (`build_bosses.py`). Mouser, Tryclyde, Fryguy, Clawgrip and Wart, plus Mouser's bomb, Clawgrip's rock and Wart's bubbles.
  - Their tilemap-2 tiles are odd, so they come from the background pattern table. Each boss lives in its home world's background bank: grass $10, desert $12, ice $14, Clawgrip's $0A, sky $16.
  - Layouts follow the `RenderSprite_*` routines. Clawgrip's right half is the mirrored second frame 16 px over.
  - Tryclyde is approximate: the body, the tail 8 px left and below, and two heads to the left. The game moves the heads on a wobble table and draws necks between them.
- **Blocks** (`build_blocks.py`). Per world, every map tile from `TileQuads1`–`4`: each table is one palette, quads are TL TR BL BR, $00–$7F come from the world's background bank and $80–$FF from the animated bank. Background palettes `w{n}.bg0`–`bg3` are the daytime set of `World{n}BackgroundPalettes`. There are no level screens yet.
- **Mechanics** (`mech.py`, checked by `dev/test_smb2_mech.py`):
  - **Invincible:** `SBC #$10` becomes `SBC #0` in `DamagePlayer` and `PlayerTileCollision_HurtPlayer`. Falling still kills.
  - **Infinite lives:** `DEC ExtraLives` in `LoseALife` becomes `LDA`.
  - **Lives at the start:** the `LDA #$03` in `ContinueGame`.
  - **Jump height, gravity, run speed:** the per-character stat tables (Mario, Toad, Luigi, Princess, 23 bytes each). The game copies them to RAM when you pick a character. Jump speeds use sqrt scaling, run speeds are signed.
  - **Everyone can float:** copies the Princess's float time into the other three.
  - **Air jumps:** `LDA PlayerInAir` in the crouch/jump routine ($8C1D) becomes `JSR $FB40`, in the original's unused space at $FB36–$FDFF.
    - On the ground, the hook clears a count at $055D (the RAM map's "FOR RENT" byte) and carries on.
    - In the air, a new A press bumps the count and calls `PlayerStartJump` plus the jump sound, then jumps to the in-air path ($8C63). For Double jump, a count of 1 blocks further jumps.
- **Next:** level screens, character-select sprites, Rev 0.

## Contra (USA)

`CONTRA_PROFILE`: UNROM, 128 KB PRG, **CHR-RAM**. It's built by `dev/gen_contra/` from the vermiceli/nes-contra-us disassembly, which rebuilds the ROM byte for byte with cc65.

- **Compressed graphics (`profile.chr_ram`).** All art is RLE in `graphic_data_xx` blocks, unpacked into the PPU per level.
  - **Virtual offsets.** The app decodes each block (`gfxDecode`, mirroring `write_graphic_data_to_ppu`) and gives its tiles virtual offsets: `vbase (0x1000000) + block * 0x2000 + PPU address`. `srcTile()` reads them; `chrEdits` key on them like any tile.
  - **Mapping objects to tiles.** An object's `chr_area` names a per-level PPU map (runs of `[tile, count, offset]`), so tokens resolve to virtual or raw offsets. The boss areas (`L1b` etc.) include the uncompressed `alt_graphic_data` tiles in bank 2, which are plain offsets.
  - **Build.** Only edited blocks are re-encoded (`gfxEncode`: greedy, runs of 3+). A block that fits goes back in place. Otherwise it moves to its bank's free tail (`free`: bank 2 707, bank 4 575, bank 5 2508, bank 6 730 bytes), and `graphic_data_ptr_tbl` is repointed. Block 0a carries `aliases: [0x10]` + `prefix`, because 10 reads 0a's data flipped from 2 bytes earlier.
  - **Ruby.** `SMB.gfx_decode/gfx_encode`, `Rom#tile_bytes/set_tile_bytes/pack_chr_ram!`, byte-identical to JS. The encoder reproduces every original block at its original size.
- **Palettes.** `gp.XX` are `game_palettes` entries. `L1.0`–`L1.3` (sprite) and `L1.bg0`–`L1.bg3` (background) are `same_as` aliases from each level header, so editing a shared palette edits it everywhere. `palIdFor`/`palRef` follow aliases, and the load/build/export loops skip them. Per-tile numeric and area-relative palettes now appear as editable rows.
- **Sprites.** 35 objects from `sprite_ptr_tbl_0/1` (players outdoor and base, bullets, falcons, explosions, soldiers, level enemies, bosses, ending). Bill uses sprite palettes 0 + 1; Lance is the same tiles all in palette 1 (`sprite_attr_start_tbl` $05).
- **Blocks.** Per level: first screen, a tile sheet, and a boss-area screen drawn with the alt graphics. Indoor levels use a flipped copy of block 0a (block 10); the generator adds `h` to those tokens.

- **Contra mechanics.** Checked by `dev/test_contra_mech.py` in cynes.
  - **Invincible:** `@collide_with_enemy`'s `LDA NEW_LIFE_INVINCIBILITY_TIMER,x` becomes `LDA #1`. Weapon pickups and platforms run before it; pits still kill.
  - **Lives:** infinite lives turns `DEC P1_NUM_LIVES,x` into `LDA`. Extra lives at the start is the immediate in `init_player_lives`.
  - **Starting weapon:** `player_state_routine_00` calls a routine at `$F612` (unused bank-7 space), which gives the chosen weapon when a life starts with the normal gun. Keep-weapon turns the `STA` in `init_player_and_weapon` into an `LDA`.
  - **Jump height:** the signed 16-bit Y velocities (the engine's `words` now take `signed`).
  - **Gravity:** the `apply_gravity` `ADC #$23`.
  - **Run speed:** the ±1 X velocities.
  - **Air jumps:** `@player_jump_check`'s `JMP handle_jump` goes through `$F620`. A new A press re-runs `set_jump_status_and_y_velocity`, and bit 3 of `PLAYER_JUMP_STATUS` marks a used double jump (the game doesn't use bits 1–3, and landing clears the byte).

## Castlevania (USA) (Rev 1)

`CV_PROFILE`: UNROM, 128 KB PRG, **CHR-RAM**, but unlike Contra the art is stored **raw** in PRG. There's no public disassembly, so `dev/gen_castlevania/` works from the ROM plus the cynes emulator.

- **Graphics sets.** The loader at `$FD23` (fixed bank) copies "sets" from `$FDBB`. A set is a list of `bank, CPU source, PPU address, length` records, ending with `$FF`. `$C8B0` gives the set for each stage (0–18). Each block's PPU contents are set 3 (Simon, common sprites, the status bar font) overlaid with its own set. These were checked against the game's CHR-RAM in cynes save states (CHR-RAM sits at offset 11234, nametable 0 just before it).
  - The profile uses `chr_ram` with no compressed `blocks`. `areas` map each block's tiles straight to file offsets, so edits are plain tile writes, and Ruby needs nothing new.
  - `chr_link_sets` carry an edit to identical tiles at the same PPU address in the title, intro, map and ending sets.
- **Sprites.** The drawer at `$80D6` (bank 0) reads pointer tables `$8FBE` (codes 00–7F) and `$90BE` (80–FF).
  - Each entry is a count, then parts. A part is a Y byte (signed Y = byte >> 1; bit 0 = reuse the previous attribute), a tile, an optional attribute, and X.
  - `$80 lo hi` jumps into a shared list and `$81` returns. Sprites are 8×16 (PPUCTRL `$B0`).
  - Many codes are different enemies in different blocks, because the block's set decides the tiles. Each object names its block (`B1`–`B7`). They were picked by rendering every code in every block and by logging codes the game draws (`$031C,x`) while walking each stage (`explore.py`).
- **Palettes.**
  - Sprite palettes (`spr.0`–`spr.3`) are VRAM string 6 (`$CCF9` table), shared by every stage. The `B1.0`… entries are aliases of them.
  - Background palettes come per block from string `$FB9B[stage]`.
- **Blocks.** Each stage's first screen comes from nametable 0 after warping there, plus a tile sheet per block.
  - The warp: set `$28`/`$29` to the stage, game state `$18 = $0C`, step `$19 = 5`. That's the restart path that runs the set load.
- **Mechanics** (`mech.py`, checked by `dev/test_castlevania_mech.py`):
  - **Invincible:** `SBC $4B` in the damage routine becomes `SBC #0`, so knockback still happens.
  - **Infinite lives:** `DEC $2A` becomes `LDA`.
  - **Lives at the start:** the two `LDA #4 / STA $2A`. Number knobs now take `also` (more offsets) and `bias` (the byte = the shown number + bias).
  - **Hearts:** infinite hearts NOPs the two `DEY`s on `$71`, and the stopwatch's `SBC #5` becomes `SBC #0`. The start amount is the `LDX #5` that refills hearts each life.
  - **Starting kit:** subweapon (`$015B`: 08 dagger, 09 cross, 0A stopwatch, 0B holy water, 0D axe), shots (`$64`) and whip (`$70`).
    - All three share a hook at `$BA40` (bank 6 free space), called from the three `LDA #0 / STA $015B / STA $64` resets and the whip reset on death. The new-game `STX $70` is NOPed.
    - Choice/number knobs with `install` write the hook first, then their value byte.
  - **Damage:** the immediates 8/12/16 in the damage routine.
  - **Jump height:** the jump table at `$9B90`, signed. The walker plays it forward, then mirrored for the fall. `$F8` means "hold" and `$80`/`$81` are markers, so the most per frame is 7.
  - **Air jumps:** the jump state's `LDA #0 / JSR $9B1E` goes through `$BA60`. It clears a counter at `$07E0` (unreferenced RAM) on a jump's first frame. A new A press restarts the table going up.

## The Legend of Zelda (USA) (Rev 1)

`ZELDA_PROFILE`: MMC1, 128 KB PRG, **CHR-RAM** with the art stored raw in PRG, like Castlevania. It's the first top-down game, so "blocks" are the overworld and the nine levels instead of stages. `dev/gen_zelda/` uses the aldonunez/zelda1-disassembly (PRG0) for labels and `bins.xml` offsets. Those offsets are the same in Rev 1, and everything is checked against the Rev 1 ROM and cynes. Only Rev 1 (PRG1) is supported. The gold-cart first release (PRG0) isn't.

- **Graphics.** CHR-RAM per area = a common set (`$0000`, `$1000`, `$1F20`, plus the title's demo sprites at `$0700`) and then either the overworld set or the underworld set, plus each level's "special" (`$09E0`) and boss (`$0C00`) sets. The table is in `gfx.py`. All 10 areas match the game's CHR-RAM in cynes save states exactly (CHR-RAM at state offset 994, nametable 0 at 17378).
- **Sprites.** The animation tables are found by pattern (`anims.py`): the frame-start table, a heap of tiles, and an attribute heap (`0xCC` long). Most enemies are drawn as a left tile plus a mirrored or second right tile. `mirrored_guess` decides which, and `objects_def.py` overrides it where it guesses wrong.
  - Aquamentus and Ganon come from their own frame tables. Ganon's right column is the left one flipped.
  - Items use the item tile and palette tables. Narrow items (`$20`–`$61`, `$F3`) are one column. Slim ones are mirrored 7 px apart.
- **Palettes.** `LevelInfo` blocks (overworld, then 252 bytes per level) start with `3F 00 20` and then 32 bytes. `spr.0`–`spr.2` are shared, mirrored into every area with identical bytes. Level 3 has its own Link row. `{area}.3` and the four background rows are per area.
- **Blocks.** "Overworld" has eight rooms captured in cynes, by booting a copy of the ROM whose LevelInfoOW start room (`+0x2F`) is changed. Each level has its entrance room (warp: `$10` = level, `$12` = 2, `$11` = `$13` = 0). Each block also has a tile sheet. The playfield is nametable rows 8–29.
- **Mechanics** (`mech.py`, checked by `dev/test_zelda_mech.py`):
  - **Invincible:** in `Link_BeHarmed`, after the ring halves the damage, `LDA HeartPartial` becomes `RTS`. The hurt sound and the shove still happen.
  - **Damage:** `ObjTypeToDamagePoints` (93 bytes: the low nibble is whole hearts, the high nibble is 16ths) is rescaled. Entry 0 is the `RTS` of the routine before it, so it's left alone.
  - **Sword beam at any health:** NOPs the two full-health branches.
  - **Bombs never run out:** `DEC InvBombs` becomes `LDA`.
  - **Walking speed:** the `LDA #$60` in `InitLinkSpeed`, in quarter-pixel units. Each movement step adds at most 1 px, so `$80` and `$A0` both give 2 px a frame.
  - **Starting kit:** register mode's `LDY #$25 / LDA #8 / STA ($C0),Y` (new file's max bombs) becomes `JSR $AF90` + NOPs. `$AF90` is bank 2 free space. It saves X (the save slot) and writes (slot, value) pairs from a table at `$AFB0` into the new file's items, up to `$FF`.
    - Every pair starts as a vanilla write: max bombs 8, hearts `$22`, and zeros for the rest. Each knob owns one value byte, so knobs combine freely.
    - Toggles can now have `install` too: the engine writes it when the toggle is on.
    - Kit changes only reach files registered after patching.

## SNES: Super Mario World (USA)

The SNES editor is its own page (`snes/`), so the NES page didn't change except for a link. CONTRIBUTING.md has the layout and the profile format. The pieces:

- **Formats** (`snes/lib/`):
  - `lz2.js`: Nintendo LZ2. The encoder is greedy and deterministic: at each position it takes the command that saves the most bytes (repeat, byte fill, word fill, increasing fill), ties going in that order, with literals otherwise. It finds repeats through hash chains on 3-byte keys and takes the earliest of the longest matches.
  - `tiles.js`: planar tiles. "3" is SMW's 24-byte 3bpp form.
  - `color.js`: BGR555.
  - `rom.js`: LoROM, matching, decoding, and `build()`.
  - `tools/snes_build.rb` and `dev/snes/lz2.py` / `tiles.py` mirror these byte for byte. `test_smw.py` checks all three encoders on all 52 files.
- **Build:** an edited file is re-encoded. If it fits its old space it goes back in place. If any doesn't fit, all 52 files are re-encoded and packed from `$08:8000` in ROM order (GFX32, GFX33, GFX00–31), and the pointers are rewritten:
  - the three GFX tables at `$00:B992/B9C4/B9F6`;
  - GFX33's `LDY #`/`LDA #bank` in `CODE_00B888`;
  - GFX32's `LDA #$8000`;
  - the `dl` pair at `$00:B882`.
  - GFX32's bank is whatever bank GFX33's read ended in, so GFX33 must end inside bank 08 (`max_end`). Our encoder is 6,591 bytes smaller than Nintendo's over all files, which is the room edits grow into. The header checksum is fixed.
- **Graphics facts:**
  - GFX00–31 are 3bpp in ROM. The upload (`UploadGFXFile`) makes 4bpp, and plane 3 is either 0 (colours 0–7) or the OR of the other planes (colours 8–15). The second form applies to GFX01/17 tiles $6E–6F/$7E–7F, to tileset ≥ $11's file 08, and to file 1E. Parts carry flag 4 for colours 8–15.
  - GFX32 (Mario, Yoshi and others) is 4bpp, decompressed to `$7E:2000` at boot and DMAed per pose.
  - Sprite tiles are at VRAM `$C000`: SP1–SP4 = `$0104..$0101`, reversed.
  - Layer 1/2 tilemaps are 64×64 at VRAM `$4000`/`$6000`, and BG tiles are at `$0000`.
- **Palettes:** `smw.py`'s `cgram_sources` models `LoadPalette`. It matches live CGRAM in every level checked, except the animated colours. Colour 1 of every palette is an immediate in `LoadPalette` (`LDA #$7FFF` sprites, `#$7FDD` background), and the profile points at those operands. The backdrop is `BackAreaColors[header]`.
- **Frames are captured, not hand-built.** Mario's poses come from a scratch ROM whose draw routine reads the pose from `$1B97`. Sprites are OAM groups per slot while Mario hovers through every level. Items are spawned into slot 9. Everything is mapped back to (file, tile) by matching VRAM bytes, so it's right by construction. Bosses mostly live behind doors and in Mode 7, so few are captured yet.
- **Mechanics** (`dev/gen_smw/mech.py`, checked by `dev/test_smw_mech.py` in play):
  - **Invincible:** `HurtMario` starts with `RTL`.
  - **Infinite lives:** `DEC PlayerLives` becomes `LDA`.
  - **Lives at the start:** the new-game `LDA #4`, with a bias of −1.
  - **Timer stands still:** `DEC InGameTimerFrames` becomes `LDA`.
  - **Jump height:** the 16 take-off speeds at `$00:D2BD`, signed, sqrt-scaled.
  - **Start as …:** two hooks in `$00:FF93`, replacing `STZ Powerup` in `MarioDeathAni` and in the new-game setup.
- **Emulator notes** (`dev/snes/emu.py`):
  - In the Snes9x v9 snapshot, CGRAM is at PPU block +63 as big-endian words, and OAM is at +2002.
  - stable-retro allows one emulator per process. `SNES()` closes the previous one.
  - To force a level, set `$0109` = translevel and game mode `$0B` from the map. Levels $101+ need the scratch ROM (`capture_levels.submap_rom`).
- **Next:** bosses (Koopalings, Bowser, Reznor), Yoshi colours, the overworld, more mechanics (run speed, gravity, cape flight).

## SNES: Mega Man 7 (USA)

`snes/profiles/mm7.js`, built by `dev/gen_mm7/`; its README has the details. HiROM, 2 MB, with no public disassembly or RAM map, so the RAM, the sets table and the code patterns were found in the emulator.

- **Graphics:**
  - The 184 sets are Capcom LZ (`snes/lib/clz.js`, `CLZ` in Ruby, `dev/snes/clz.py`). A control byte gives 8 flags, high bit first. A 1 flag means 2 bytes `LLLLLLDD DDDDDDDD`: copy L from D back. The size comes from the table.
  - Our encoder is an optimal parse: 12,740 bytes smaller than Capcom's over all sets, though 15 sets are individually larger. A repack walks the sets in ROM order and rewrites the 24-bit table entries. Ruby takes about 16 s for a full repack.
  - Mega Man's tiles are uncompressed in bank `$19`: `raw` files, written in place.
- **The page:** `rom.js` has per-file codecs (`lz2`/`lz1`/`clz`/`raw`) and HiROM. Raw files are skipped by repacking.
- **Reaching content:** a published password, poked into `$1DF2`, gives the stage select with all 8 masters. Frames come from flying through each stage. The robot masters come from their intro poses: clear the weapon bit and `$0B7C` while the password loads, and the intro plays again.
- **Mechanics:** invincible, infinite lives, lives at the start, jump height, gravity, air jumps (double or unlimited, via hooks in the jump and fall states) and a new-game starting kit (weapons, Rush Jet/Search, Super Adaptor, Energy Balancer, Exit, Beat, tanks, bolts). `dev/gen_mm7/README.md` has the hook details, and `test_mm7_mech.py` checks each one in play (28 checks).
- **Next:**
  - Boss fights, Bass, and Wily's machines: the Wily 4 teleporters, or a checkpoint/room variable.
  - Enemy names.
  - Weapon colours: the menu cursor isn't `$30` or `$0BC7`.
  - Weapon energy.

## N64: Super Mario 64 (USA)

`n64/` (page) + `n64/lib/rom.js` + `n64/profiles/sm64.js`, Ruby `tools/n64_build.rb`, checked by `dev/test_sm64.py` (`SM64_ROM`). Added 2026-12-18 for colour swaps ("make Mario look like Luigi").

- **Byte order.** Dumps come as `.z64` (big-endian, `80 37 12 40`), `.v64` (16-bit swapped) or `.n64` (32-bit reversed). Everything is normalized to `.z64`, fingerprints included (CRC32 `3CE60709`), and downloads are `.z64`.
- **Mario's colours** are the six `gdSPDefLights1` groups at the start of segment 4 (decomp `actors/mario/model.inc.c`): overalls 0x00, cap & shirt 0x18, gloves 0x30, shoes 0x48, skin 0x60, hair 0x78. Each is ambient RGB ×2 then light RGB ×2 (+ direction). The game's shadows are exactly half the main colour, so the page derives them unless "Pick the shadow colours myself" is on.
- **Segment 4** is MIO0 at 0x114750 (0x35378 bytes unpacked), loaded by `18 0C 00 04 00114750 001279B0` at 0x2ABCA0. An edited build writes it raw at 0x800000, makes that command `17 0C 00 04 00800000 00835378` (LOAD_RAW), and pads the ROM to 16 MB (the same move sm64extend makes for every segment). The boot checksum only covers 0x1000–0x101000, so it doesn't change, but it's recomputed anyway.
- **IPS** for a grown ROM writes the padding as RLE records (`lib/files.js`); same-size ROMs (NES/SNES) give the same patches as before.
- **The ROM is kept in IndexedDB** (`rom-studio-n64-v1`), since 8 MB doesn't fit in localStorage. Colours autosave in localStorage under the same key.
- **Verified:** JS == Ruby, IPS rebuilds the output, reopen round trip, untouched build == original, all three byte orders open; both ROMs boot in mupen64plus (rice), and in the attract demo the pixels that differ are red/blue in the original and green in the edit.
- **Preview** (`n64/lib/model.js` + `render.js`, profile `preview`): reads Mario from the ROM and draws him with the current colours, ~2 ms a frame, drag to turn.
  - `model.js` walks the geo layout from `mario_geo_load_body` (0x17002CE0; segment 0x17 is raw at 0x1279B0), taking case 0 of every switch (cap on, eyes open, fists) and only opaque-layer lists (so no wing-cap wings). Animated parts are posed with frame 0 of `MARIO_ANIM_IDLE_HEAD_LEFT` (0xC3) from the animation table at 0x4EC000 (`count`, `srcAddr`, then `offset, size` pairs; each animation's `values`/`index` are offsets from its own start). Matrices follow `mtxf_rotate_xyz_and_translate`, child = local × parent.
  - It runs the F3D lists like the RSP: vertices are transformed when loaded and stay in the 16-entry buffer, so the `*_shared_dl` lists stretch triangles between the previous part's vertices and their own (the elbows and knees). Lights (`G_MOVEMEM` 0x86 light, 0x88 ambient) also persist, and each vertex remembers which colour slot lit it.
  - `render.js` is a z-buffered rasterizer: shade = ambient + light × N·L (light fixed in view space), textured triangles blend the RGBA16 texture over the shade by its alpha (`G_CC_BLENDRGBFADEA`): eyes, buttons, sideburns, moustache, cap emblem.
  - Model: 944 vertices, 752 triangles, 5 textures. The test checks those counts and that the Luigi preset turns the drawn red to green.
- **Pictures** (profile `textures`, tab "Pictures"): the 32×32 RGBA16 textures in segment 4 (emblem 0x1890, eyes 0x3090/0x3890/0x4090, knocked-out eyes 0x7890, moustache 0x2890, sideburns 0x2090, buttons 0x1090), painted with pencil (sizes 1–3), fill, see-through and pick, with a mirror option. A changed picture is saved as hex in `state.textures` and written into the raw segment copy (JS and Ruby). See-through pixels show the shaded colour underneath (`G_CC_BLENDRGBFADEA`). Checked in mupen64plus: a painted L shows on the cap in the attract demo.
- **Tints** (profile `tints`, page only): colours that live in pictures. The moustache (pure black) and sideburns (dark reds) follow the hair slot; "Eyes" is its own row and recolours the iris blues in the open and blinking eyes. Each picture's commonest matching colour becomes the new colour and the other matching pixels keep their brightness relative to it ((lum + 8) / (lum_ref + 8)). A picture follows only while it still equals the last tint, so hand-painting one takes it out of the tint. `state.tints` keeps the eye colour for reopening; builds only see the pictures.
- **Power-ups** (profile `textures` with `mode`, `preview.modes`): the wing cap's wing and wing tip (32×64 at 0x8090, 0x9090) and the metal cap's shine (64×32 at 0x0090) are paintable. The preview has Normal / Wing cap / Metal cap; picking a power-up picture switches to its mode. Wing cap = the normal body plus the `GEO_TRANSLATE_ROTATE` wing nodes (hidden otherwise) and their alpha-layer list (`G_CC_DECALRGBA`, two-sided, cut out where the picture is clear). Metal cap = `mario_metal_geo_body` (0x17001AC4), every triangle `G_TEXTURE_GEN`: the renderer derives the texture coordinate from the view-space normal and filters bilinearly. "Tint with this colour" recolours a whole picture keeping its lights and darks (brightest pixel = the pencil colour): one tap for Gold Mario. Geo rotations (`0x10`, `0x12`) are in degrees. Not verified in an emulator boot (needs the caps in play); the bytes are checked.
- The eyes looking left/right/up/down (0x5890–0x7090) are marked unused in the decomp's layout, so they're not in the list.
- **Characters** (page only): the unit you make, a name + colours + pictures. A bar above the tabs lists them (+ New, and for the picked one: name, Copy, Download, Open…, Delete). Every change saves into the picked character as you go (`saveCurrent` from `persist`), in localStorage `rom-studio-n64-characters` (`{list: [{id, game, name, colors, pictures, tints, at}], current: {game: id}}`); switching clears undo. Presets are "Start from" (colours only). File format `rom-studio-n64-character/1`: `{format, game, name, colors: {slot: {main, shade}}, pictures: {id: RGBA16 hex}, tints: {eyes}}`; `pictures` = every picture that differs from the game's (painted or tinted), `tints` only keeps the eye picker's value. Open… (and Open project…) also take older `rom-studio-n64-palette/1` files; ones without pictures get them from the tints. Saved looks from before characters (`rom-studio-n64-palettes`) move in once; work in progress becomes "My Mario". Opening a project zip adds it as a character. Download builds the ROM from the picked character and names it after it.
- **Abilities** (profile `abilities`, tab "Abilities", `state.abilities` with only non-defaults; saved in characters; the Luigi preset brings Higher + Floaty). Code patches in the main segment (ROM 0x1000 = RAM 0x80246000), built identically by `rom.js` `abilityWrites` and `n64_build.rb` `ability_writes`:
  - Jump height: the `lui a1` float constants passed to `set_mario_y_vel_based_on_fspeed` in `set_mario_action_airborne` (jump 42 @0x80252734, double 52 @0x80252610, triple 69 @0x80252678, backflip/wall kick/side flip 62 @0x80252660/0x80252764/0x802527b4), ×1.1 / ×1.25.
  - Falling: `apply_gravity`'s usual `vel[1] -= 4.0` (@0x8025699c, the 4.0 after the wing cap's -37.5s), ×0.75 / ×0.5.
  - Running: `update_walking_speed`'s 32 (@0x80265280), 48 limit (@0x802653cc, @0x802653e8) and the 43 in `1.1 - v/43` (@0x80265364), plus `update_mario_joystick_inputs`' stick / 2.0 (@0x802539ac, divided), ×1.25 / ×1.5. Without the 43 and the stick divisor, a higher top speed is never reached.
  - Lives at the start: `numLives = 4` in `init_mario_from_save_file` (`li` @0x80255018). Never run out: the four `numLives--` (`addiu -1` @0x80259ca4, 0x80259d34, 0x80259dc0, 0x80259f78) become `+0`.
  - Float immediates round to the nearest float with a zero low half (`(bits + 0x8000) >> 16`). Measured (A held): jump 242 / 21 frames in the air normally, Higher 291/24, Super high 371/27, Floaty 315/28, Moon 462/42, Higher + Floaty 380/31; top run speed 32.3, Fast 40.3, Super fast 48.2; lives 10 → 10 after a death with Never run out.
- **Size** (ability `size`, Tiny 0.5 / Small 0.75 / Big 1.25): how he looks (`mario_geo`'s GEO_SCALE value @0x12A794, 16384 = 0.25; shadow size @0x12A78A) and how big he is (bhvMario `SET_HITBOX(37, 160)` @0x21CCD4; the per-frame hitbox height 160 / 100 @0x802546ec / 0x802546d4; wall checks (height, radius) walking 30/24 and 60/50 @0x80255b1c–b38, in the air 150/50 and 30/50 @0x802560d4–f0). Ceiling clearance (160, ~a dozen places) is left alone so Big Mario can't get stuck. The choice writes `values` (bytes in data) as well as `floats`.
- **Shape** (ability `shape`, per-axis `xyz`): `squish_mario_model` resets his scale to (1, 1, 1) every frame he isn't squished (`vec3f_set` lui a1/a2/a3 @0x802535bc/c0/c8); those become the shape. Looks only. Tall (Luigi preset) 0.9/1.15/0.9, Very tall (Waluigi) 0.75/1.35/0.75, Big & wide (Wario) 1.3/1.1/1.3, Short & wide, Skinny. Measured: Mario's object at 0x8034B888 (MarioState.marioObj), scale +0x2C (Tiny + Very tall reads 0.75/1.352/0.75), hitbox radius/height +0x1F8/+0x1FC (19/80 for Tiny); he still stands, jumps 242 and dies normally. The preview draws at a fixed scale (normal Mario ~56% of the height, feet on the ground; `preview.scaleBy`), with a dashed "normal height" line when size or shape changes. The harness's `shot FRAME` saves a screenshot (`run.py` `shots_to`).
- **Invincible** (toggle `invincible`): in `update_mario_health` the four ways health goes down become "- 0": poison gas `addiu -4` (ROM 0xF0EC), deep/icy water `li 1` / `li 3` (0xF1A8, 0xF1A4) and getting hurt `addiu -0x40` per hurtCounter tick (0xF204; enemies, fire, lava, falls). He's still knocked back; bottomless pits, quicksand and anything that sets health directly still count. Checked in the game: 8 hurt ticks cost 0x200 health normally, 0 with it on.
- **No knockback** (toggle `noknockback`, `patches`: whole instructions as hex, on/off): in `take_damage_and_knock_back` (ROM 0x8998) the tail `drop_and_set_mario_action(m, determine_knockback_action(..), damage)` (0x8A5C..0x8A70) becomes `m->invincTimer = 30; return FALSE` (lw t4, 0x28(sp); li t5, 30; sh t5, 0x26(t4); b to the epilogue; move v0, zero), and the big-knockback push `swc1 forwardVel` (0x8A28) becomes a nop. The damage and sound are already done before that (take_damage_from_interact_object adds hurtCounter). Fire, shocks and lava are other interactions and still throw him. Checked as bytes and that the game runs; not yet with a real enemy hit.
- **Start with** (choice `powerup`; choices can now write `ints` with each option's `value`): init_mario's `flags = MARIO_NORMAL_CAP | MARIO_CAP_ON_HEAD` (`li 0x11` at ROM 0xFB98) plus wing 0x08, metal 0x04 or vanish 0x02. capTimer stays 0, so they never run out; set again every level and life. Collecting a cap box starts a timer that clears all special caps when it ends (until the next level or life). Checked in the game: flags 0x11 normally, 0x13 with Vanish.
- **Bosses go down in one hit** (toggle `onehit`, `ints` and `bytes`): King Bob-omb and the Whomp King `SET_INT(oHealth, 3)` in their behaviours (ROM 0x21A03C, 0x21C9C0) and the `o->oHealth = 3` where they and the Big Boos reset (`li 3` at 0x622D8, 0x7F998, 0x81E30), Bowser's last fight (`sBowserHealth` {1, 1, 3}, the 3 at 0xEB5F6), Eyerok's and Wiggler's hitbox health 4 -> 2 (they count down to 1; 0xEDCAA, 0xED926). Checked as bytes only, not played: with health 1 Bowser's last platform breaks at the first throw (`bowser_falling_platform` checks health 1), and the Big Boo skips its shrinking steps. Ordinary enemies already go down in one hit.
- **Hats** (profile `hat` + `hats`, tab "Hat", `state.hat` = a hat id and `state.hatSize`, saved in characters): a hat in place of the cap on his head, looks only. For now there is **one, the top hat**, sized to his head (an earlier set of eight was far too big; get one right first, then add more the same way). Shapes are made by `dev/gen_hats.rb` (`ruby dev/gen_hats.rb > n64/profiles/sm64_hats.js`) from lathes and rings in a frame fitted to the cap opening (centre head x 117, y -2, tilted 26.5 degrees forward): the top hat is 132 front to back at his head, 0.95 of that sideways (`SIDE`), crown to u 200 and leaning forward (`LEAN`) to stand straighter than his cap, brim 180 curled up at the sides; written as F3D Vtx hex in batches of at most 16, plus wing and emblem spots.
  The build (`applyHat` / `apply_hat`): folds the cap's brim back (head y past 88 pulled to 88) and **tucks** the rest (`hat.tuck`: above frame u 10, squashed by 0.45 and pulled in by up to 0.72) into a low hair-coloured dome that a snug hat covers, without moving the edge where it meets his face and hair; copies the two cap lists (close up 0x040116F8, far away 0x04018370; metal Mario uses the same); writes the hat's vertices and list and a short list per cap (hair lights, the cap copy, cap lights, the hat) into the **spare room** `hat.spare` = 0x4890..0x7890, six eye pictures the game never shows, and turns each cap list into a call to its short list. The emblem patches (`hat.emblems`) move to the hat's front as flat decals (turned from their average normal to forward, flattened, `emblemLift` in front of the hat's surface found by a ray cast through the hat's `emblem` spot), each emblem list becomes [cap lights, call a copy]. A band under the hat closes it in to radius 110 so there's no gap seen from below. `hatPoints` moves the wing cap's 16 wing nodes to the hat's wing spot. **Size** (0.8 to 1.3) scales the whole hat about the frame's centre. The same arithmetic in `rom.js` and `n64_build.rb` keeps the bytes identical. The segment must keep its size: appending ~7 KB to Mario's data hangs the game loading the castle grounds (out of memory). Checked in the game at 0.8, 1 and 1.3, and with the wing cap. Not changed: the cap in his hand and the cap that flies off (other models).

- **N64 harness** (`dev/n64harness/harness.c`, `run.py`): a libmupen64plus frontend that is its own input plugin (scripted per-frame buttons and stick), attaches rsp-hle and rice (under `xvfb-run`; the core only counts drawn frames), turns the speed limiter off, prints watched RAM every frame (`DebugMemGetPointer`), and can poke RAM. SM64 route: Start ×3 on the title, file-select cursor to (-98, 43) and A, A every 30 frames to 1910 (Lakitu's text), Mario idle by 1999; MarioState at 0x8033B170 (action +0x0C, pos +0x3C, vel +0x48, forwardVel +0x54, lives +0xAD, health +0xAE). Dying: poke health to 0x00FF. ~50 s per 2600 frames.
- **Not yet:** the title screen's head (Goddard, its own data), the HUD's life icon (still red), other poses, other characters/objects, other N64 games.

## ROM facts (SMB World, NROM)

16-byte header, PRG at 0x10, CHR at 0x8010 (sprites) / 0x9010 (BG). File offset = addr − 0x8000 + 0x10. Labels from the Xkeeper0 smb1 disassembly. Key ones: `Palette0_MTiles` $8B10, `Palette3Data` $89D1, `ColorRotatePalette` $89C3, `BackgroundColors` $85CF, `PowerUpGfxTable` $E6BE, SoundEngine $F2D0.

## How it's been verified (keep doing this)

1. Browser zip → `ruby tools/smb_patcher.rb build x/config.json` → the `output` ROM byte-identical to the browser's.
2. Reopen the downloaded zip → download again → identical zip.
3. Sound/music: page model vs py65 running the real ROM engine, register-for-register.
4. Profile frames vs ROM tables (enemies, power-ups, metatiles).

### Running the checks (`dev/`)

```sh
cd dev && npm install                    # js-yaml for the page's YAML loader
pip install playwright py65 pillow lupa cynes  # lupa only for test_capture.py; cynes = NES emulator for mechanics/MM3 checks
export SMB_ROM="/path/to/Super Mario Bros. (World).nes"   # never commit it
./run_all.sh
```

| script | checks |
|---|---|
| `test_bench.py` | player rig, skins, zip round trip, Ruby parity, phone layout |
| `test_objects.py`, `test_powerups.py` | enemy/item frames vs ROM tables, painting, palettes, Ruby parity |
| `test_blocks.py` | metatiles vs ROM, BG palettes/shimmer/sky, Ruby parity, round trip |
| `test_sounds.py`, `test_scope.py` | SFX model vs the real engine (py65, `sfx_truth.py`), scope trace |
| `test_music.py` | page 6502 vs py65 (`music_truth.py`), repack lossless, space meter |
| `test_player_mode.py` | SMB: the game's Mario & Luigi by default (untouched build, paint + recolor, JS == Ruby, reopen), switching to your own character and back, old saves open as the rig byte for byte |
| `test_ipad.py` | the standalone `nes.html` at iPad size with touch |
| `test_capture.py` | `tools/sprite_capture.lua` logic (lupa) |
| `sfx_compare.js`, `music_test.js` | node versions of the model-vs-engine checks (`sfx_model.js`, `music_model.js`) |

Other games: `MM3_ROM`, `SMB2_ROM`, `SMB3_ROM`, `CONTRA_ROM` and `CV_ROM` add `test_mm3`, `test_mm3_rush`…, `test_smb2(_mech)`, `test_smb3(_mech)`, `test_contra(_mech)` and `test_castlevania(_mech)`.

Each test writes scratch output to `dev/<name>_test/` (ignored by git).

## Recent history

- 2026-10-18: Blocks tab (textures + palettes only, no level layout editing, by request).
- 2026-10-20: downloads broke in the Claude desktop artifact panel ("Cannot read properties of null"). Fixed with the PNG fallback + per-piece export + rescue dialog. Mark's unsaved character (**PIP / PAP**: P1 `02 06 04`, P2 `06 02 04`, fire `15 37 20`, custom big walk 1 pose `back_arm -26, back_leg -23, torso 2, front_leg 27, head 0, front_arm 25`) was rebuilt from screenshots; every frame and badge matched. Saved as `pip_pap_project.zip`.

## Next

- [ ] MM3: Doc Robot and Wily bosses; per-weapon poses; per-area block palettes.
- [ ] Mega Man 6 (CHR-RAM; uncompressed graphics in PRG): run `tools/sprite_capture.lua` in MesenCE 2.2.1 → `capture.jsonl`, then write `capture_to_profile.rb`, allow PRG tile offsets (relax the CHR-range check in `import_objects` and the SMB-only ROM validation), and support freely placed sprite frames.
- [ ] Optional: original blank enemy templates; a CLI `skin` subcommand.

Copyright line held throughout: no Nintendo art in the repo, no drawn look-alikes of known characters; all game data is read from the user's ROM.
