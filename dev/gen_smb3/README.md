# SMB3 profile generator

Rebuilds `SMB3_PROFILE` in `nes.html` from your own ROM, Super Mario Bros. 3 (USA) (Rev 1) (PRG1, headerless CRC32 `2E6301ED`), and the text of the [captainsouthbird/smb3](https://github.com/captainsouthbird/smb3) disassembly (Southbird, 2012), which rebuilds PRG1 byte for byte. The scripts only read the `.asm` files as text (labels, constants, `.byte` tables); every table is then found in your ROM by matching its bytes, so nothing needs to be assembled. Nothing from the game or the disassembly is committed.

```sh
export SMB3_ROM="/path/to/Super Mario Bros. 3 (USA) (Rev 1).nes" SMB3_DIS=/path/to/smb3
python3 cap_objects.py                 # spawns every object in cynes (about 10 minutes); writes $SMB3_CAP (default /tmp/smb3_objects_cap.json)
WRITE_HTML=1 python3 build_profile.py  # writes the const SMB3_PROFILE line
```

- `asm.py`: the disassembly as text: RAM addresses (`.org`/`.ds`), constants, `.byte` tables, and `find()` to place a table in its PRG bank.
- `player.py`: `Player_Draw` (bank 29). A frame is 3×2 8×16 sprites from `PFxx`; the $1000 graphics page is `Player_PUpRootPage[suit] + Player_FramePageOff[frame]`. The profile reaches the 4 pages of a suit through extra `chr_banks` entries (8–10), so one object can hold all of a suit's frames. Frames face right, as the game draws them with `Player_FlipBits = $40`. The bank model matched the game on every frame of a scripted run in each suit.
- `objects.py`: object groups 00–04 (banks 1–5): names (`OBJ_*`), attributes, pattern-bank requests and pattern sets. Used for the list of objects to spawn.
- `cap_objects.py` / `emu.py`: boots into 1-1, clears the other object slots, spawns each object in slot 5 and records the sprites it draws (tiles, offsets, attributes) and the sprite banks, for 150 frames. Spawning catches every object's own drawing routine, which the pattern tables alone don't describe.
- `build_profile.py`: the 7 suits (Mario/Luigi colors from `PowerUp_Palettes`), the picked enemies/items/bosses (drops behind-background pipe masks and stray sprites), palettes (`PalSet_*` sprite set 8 and background set 0 per level tileset), and `mechanics`.
- `blocks.py`: every 16×16 tile per level tileset from `Tile_Layout_TS*` (UL, LL, UR, LR), grouped by palette (index >> 6), with the BG banks from `Level_BG_Pages1/2`.
- `mech.py`: mechanics, by byte patterns in your ROM (see HANDOFF.md).
- `render.py`: draws captures for review. Nothing it draws is committed.

Checks: `dev/test_smb3.py` and `dev/test_smb3_mech.py`.
