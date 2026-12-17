"""Draw captured frames from the ROM's CHR for review (nothing rendered here is committed)."""
from PIL import Image, ImageDraw
from asm import ROM, CHR0
NESPAL = [(84,84,84),(0,30,116),(8,16,144),(48,0,136),(68,0,100),(92,0,48),(84,4,0),(60,24,0),(32,42,0),(8,58,0),(0,64,0),(0,60,0),(0,50,60),(0,0,0),(0,0,0),(0,0,0),
(152,150,152),(8,76,196),(48,50,236),(92,30,228),(136,20,176),(160,20,100),(152,34,32),(120,60,0),(84,90,0),(40,114,0),(8,124,0),(0,118,40),(0,102,120),(0,0,0),(0,0,0),(0,0,0),
(236,238,236),(76,154,236),(120,124,236),(176,98,236),(228,84,236),(236,88,180),(236,106,100),(212,136,32),(160,170,0),(116,196,0),(76,208,32),(56,204,108),(56,180,204),(60,60,60),(0,0,0),(0,0,0),
(236,238,236),(168,204,236),(188,188,236),(212,178,236),(236,174,236),(236,174,212),(236,180,176),(228,196,144),(204,210,120),(180,222,120),(168,226,144),(152,226,180),(160,214,228),(160,162,160),(0,0,0),(0,0,0)]
def tile8(off):
    b = ROM[off:off + 16]
    return [[((b[r] >> (7 - c)) & 1) | (((b[r + 8] >> (7 - c)) & 1) << 1) for c in range(8)] for r in range(8)]
def slot_bank(banks, slot):
    return [banks[0], banks[0] + 1, banks[1], banks[1] + 1, banks[2], banks[3], banks[4], banks[5]][slot]
def sprite16(t, banks):
    """8x16 sprite t -> 16 rows of 8 color indexes."""
    base = (t & 1) * 0x1000 + (t & 0xFE) * 16; rows = []
    for half in (0, 1):
        a = base + half * 16; slot = a >> 10
        rows += tile8(CHR0 + slot_bank(banks, slot) * 1024 + (a & 1023))
    return rows
def draw(spr, banks, pals, scale=3):
    xs = [s[1] for s in spr]; ys = [s[2] for s in spr]
    x0, y0 = min(xs), min(ys); W, H = max(xs) - x0 + 8, max(ys) - y0 + 16
    im = Image.new("RGB", (W, H), (30, 30, 40))
    for t, dx, dy, at in reversed(spr):
        px = sprite16(t, banks); pal = pals[at & 3]
        if at & 0x80: px = px[::-1]
        for r in range(16):
            row = px[r][::-1] if at & 0x40 else px[r]
            for c in range(8):
                if row[c]: im.putpixel((dx - x0 + c, dy - y0 + r), NESPAL[pal[row[c]]])
    return im.resize((W * scale, H * scale), Image.NEAREST)
