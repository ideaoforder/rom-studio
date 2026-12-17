"""Every 16x16 map tile per level tileset (Tile_Layout_TSn: UL, LL, UR, LR rows of 256), grouped by palette
(a tile's palette is its index >> 6), drawn from the tileset's BG banks (Level_BG_Pages1/2)."""
from asm import table, find
LAYOUT = {1: (15, "Tile_Layout_TS1"), 2: (21, "Tile_Layout_TS2"), 3: (16, "Tile_Layout_TS3"), 4: (17, "Tile_Layout_TS4_TS12"), 5: (19, "Tile_Layout_TS5_TS11_TS13"),
          6: (18, "Tile_Layout_TS6_TS7_TS8"), 7: (18, "Tile_Layout_TS6_TS7_TS8"), 8: (18, "Tile_Layout_TS6_TS7_TS8"), 9: (20, "Tile_Layout_TS9"),
          10: (23, "Tile_Layout_TS10"), 11: (19, "Tile_Layout_TS5_TS11_TS13"), 12: (17, "Tile_Layout_TS4_TS12"), 13: (19, "Tile_Layout_TS5_TS11_TS13")}
P1, P2 = table(30, "Level_BG_Pages1"), table(30, "Level_BG_Pages2")
def tileset_blocks(ts):
    bank, label = LAYOUT[ts]; lay = table(bank, label, 1024); assert len(lay) == 1024, (ts, len(lay)); find(bank, lay)
    ul, ll, ur, lr = lay[0:256], lay[256:512], lay[512:768], lay[768:1024]
    anim = P2[ts] if P2[ts] != 0x60 else 0x60
    banks = [P1[ts], P1[ts] + 1, anim, anim + 1, 0, 0, 0, 0]
    frames = {}
    for pal in range(4):
        tiles = [t for t in range(pal * 64, pal * 64 + 64) if not all(x == 0xFF for x in (ul[t], ll[t], ur[t], lr[t]))]
        if not tiles: continue
        cols = 8; rows = (len(tiles) + cols - 1) // cols; grid = [["."] * (cols * 2) for _ in range(rows * 2)]; pg = [["."] * (cols * 2) for _ in range(rows * 2)]
        for i, t in enumerate(tiles):
            r, c = (i // cols) * 2, (i % cols) * 2
            for (dr, dc), p in zip(((0, 0), (1, 0), (0, 1), (1, 1)), (ul[t], ll[t], ur[t], lr[t])):
                grid[r + dr][c + dc] = f"{p:02X}"; pg[r + dr][c + dc] = f"bg{pal}"
        frames[f"palette {pal}"] = {"cols": cols * 2, "tiles": " ".join(sum(grid, [])), "palettes": " ".join(sum(pg, []))}
    return banks, frames
