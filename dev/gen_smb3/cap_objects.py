"""Spawn each object in 1-1 (slot 5, everything else cleared) and record the sprites the game draws for it:
[(tile, dx, dy, attr)] relative to Objects_SpriteX/Y, plus the sprite banks R3-R5. Output: objects_cap.json."""
import sys, json, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu import *
from asm import RAM
import objects
nes = boot(); enter_level(nes)
for _ in range(30): nes[RAM["Player_FlashInv"]] = 0x20; run(nes, 1)
base = nes.save()
SLOT = 5; out = {}
def clear_others():
    for s in range(8):
        if s != SLOT: nes[RAM["Objects_State"] + s] = 0
for o in objects.all_objects():
    if not o["name"]: continue
    nes.load(base); clear_others()
    px, pxh, py = nes[RAM["Player_X"]], nes[RAM["Player_XHi"]], nes[RAM["Player_Y"]]
    x = px + 56; xh = pxh + (x >> 8)
    nes[RAM["Level_ObjectID"] + SLOT] = o["id"]; nes[RAM["Objects_State"] + SLOT] = 1
    nes[RAM["Objects_X"] + SLOT] = x & 255; nes[RAM["Objects_XHi"] + SLOT] = xh
    nes[RAM["Objects_Y"] + SLOT] = (py - 16) & 255; nes[RAM["Objects_YHi"] + SLOT] = nes[RAM["Player_YHi"]]
    frames = []; seen = {}
    for t in range(150):
        clear_others(); nes[RAM["Player_FlashInv"]] = 0x20
        try: run(nes, 1)
        except Exception: break
        if nes[RAM["Level_ObjectID"] + SLOT] != o["id"] or nes[RAM["Objects_State"] + SLOT] == 0: break
        ox, oy = nes[RAM["Objects_SpriteX"] + SLOT], nes[RAM["Objects_SpriteY"] + SLOT]
        po = nes[RAM["Player_SprOff"]]; mine = set(range(po, po + 24, 4))
        spr = []
        for i in range(64):
            a = 4 * i
            if a in mine: continue
            y, tile, at, sx = nes[0x200 + a], nes[0x201 + a], nes[0x202 + a], nes[0x203 + a]
            if y >= 0xEF: continue
            spr.append((tile, (sx - ox + 128) % 256 - 128, (y - oy + 128) % 256 - 128, at))
        key = tuple(sorted(spr))
        if spr and key not in seen:
            seen[key] = len(frames)
            frames.append({"t": t, "state": nes[RAM["Objects_State"] + SLOT], "frame": nes[RAM["Objects_Frame"] + SLOT], "spr": spr,
                           "banks": [nes[RAM["PatTable_BankSel"] + i] for i in range(6)]})
    out[o["id"]] = {"name": o["name"], "frames": frames}
    print(hex(o["id"]), o["name"], len(frames), flush=True)
json.dump(out, open(os.environ.get("SMB3_CAP", "/tmp/smb3_objects_cap.json"), "w"))
