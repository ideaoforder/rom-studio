"""Player frames from Player_Draw (bank 29): 6 8x16 sprites (3 wide x 2 tall), bank = Player_PUpRootPage[suit] + Player_FramePageOff[frame]."""
import re
from asm import table, bank_src, find, ev
src = bank_src(29)
PF = {}
for ln in src:
    m = re.match(r"^PF([0-9A-F]{2}):?\s*\.byte\s+(.*?)(;|$)", ln)
    if m: PF[int(m.group(1), 16)] = [ev(x, {}) for x in m.group(2).split(",")]
assert sorted(PF) == list(range(0x51)), sorted(PF)[:5]
PAGEOFF = table(29, "Player_FramePageOff"); ROOT = table(29, "Player_PUpRootPage")
assert len(PAGEOFF) == 0x51 and ROOT == [0x50, 0x54, 0x54, 0x00, 0x50, 0x40, 0x44]
SUITS = ["Small", "Big", "Fire", "Raccoon", "Frog", "Tanooki", "Hammer"]
def sprites(frame):
    """[(tile8x16, col, row)] for the 6 sprites, unflipped (facing as drawn with FlipBits=0: left)."""
    t = PF[frame]; out = []
    mirrored = t[3] == t[4]     # bottom-left == bottom-right: the right half mirrors the left
    for i, tile in enumerate(t):
        col, row = i % 3, i // 3
        out.append((tile, col, row, mirrored and col == 1))
    return out

FRAMES = {   # frame names per suit (Player_Frame values, PF_* constants in the disassembly)
  "small": [("stand", 0x3E), ("walk", 0x3F), ("jump", 0x40), ("run jump", 0x4E), ("skid", 0x41), ("slide", 0x33), ("run 1", 0x4C), ("run 2", 0x4D),
            ("swim 1", 0x46), ("swim 2", 0x47), ("swim 3", 0x48), ("swim idle", 0x49), ("climb", 0x4A), ("hold 1", 0x2E), ("hold 2", 0x2F), ("kick", 0x42), ("pipe", 0x32), ("die", 0x4B)],
  "big":   [("stand", 0x0C), ("walk 1", 0x0D), ("walk 2", 0x0E), ("jump", 0x4F), ("fall", 0x06), ("run jump", 0x38), ("skid", 0x30), ("slide", 0x31), ("duck", 0x0F),
            ("run 1", 0x39), ("run 2", 0x3A), ("run 3", 0x3B), ("swim 1", 0x34), ("swim 2", 0x35), ("swim 3", 0x36), ("swim idle 1", 0x3C), ("swim idle 2", 0x3D),
            ("climb", 0x2C), ("hold 1", 0x29), ("hold 2", 0x2A), ("hold 3", 0x2B), ("kick", 0x2D), ("pipe", 0x05), ("grow", 0x27)],
  "throw": [("throw 1", 0x10), ("throw 2", 0x11)],
  "tail":  [("stand", 0x00), ("walk 1", 0x01), ("walk 2", 0x02), ("jump", 0x50), ("duck", 0x07), ("tail 1", 0x03), ("tail 2", 0x04), ("tail 3", 0x05), ("tail 4", 0x09),
            ("flutter 1", 0x08), ("flutter 2", 0x0A), ("fly 1", 0x36), ("fly 2", 0x37), ("fly 3", 0x38), ("skid", 0x30), ("slide", 0x31), ("run 1", 0x39), ("run 2", 0x3A), ("run 3", 0x3B),
            ("swim 1", 0x34), ("swim 2", 0x35), ("climb", 0x2C), ("hold 1", 0x29), ("hold 2", 0x2A), ("hold 3", 0x2B), ("kick", 0x2D)],
  "statue": [("statue", 0x1E)],
  "frog":  [("hop 1", 0x15), ("hop 2", 0x16), ("hop 3", 0x17), ("swim up 1", 0x12), ("swim up 2", 0x13), ("swim up 3", 0x14), ("swim idle 1", 0x1F), ("swim idle 2", 0x20),
            ("swim 1", 0x21), ("swim 2", 0x22), ("swim 3", 0x23), ("swim down 1", 0x24), ("swim down 2", 0x25), ("swim down 3", 0x26), ("climb", 0x28)],
}
SUIT_FRAMES = {0: FRAMES["small"], 1: FRAMES["big"], 2: FRAMES["big"] + FRAMES["throw"], 3: FRAMES["tail"], 4: FRAMES["frog"],
               5: FRAMES["tail"] + FRAMES["statue"], 6: FRAMES["big"] + FRAMES["throw"]}
def oam(frame, suit, flip=True):
    """[(tile8x16, dx, dy, attr)] facing right (flip=True, as the game does with FlipBits $40) and the 1 KB bank."""
    t = PF[frame]; out = []
    mirrored = t[3] == t[4]
    for i, tile in enumerate(t):
        if tile == 0xF1: continue
        col, row = i % 3, i // 3; h = 0x40 if (mirrored and col == 1) else 0
        x = col * 8
        if flip: x = [8, 0, -8][col]; h ^= 0x40     # facing right: the two body columns swap and the third moves to the left
        out.append((tile, x, row * 16, h))
    return out, ROOT[suit] + PAGEOFF[frame]
