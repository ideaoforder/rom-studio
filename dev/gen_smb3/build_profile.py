"""Build SMB3_PROFILE: players (Player_Draw model), enemies/items (spawned in cynes, see cap_objects.py), palettes, areas.
WRITE_HTML=1 rewrites the `const SMB3_PROFILE = …;` line in nes.html."""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asm import ROM, table, find, CONST
import player
FILE = lambda bank, cpu_off: 0x10 + bank * 0x2000 + cpu_off
CAP = json.load(open(os.environ.get("SMB3_CAP", "/tmp/smb3_objects_cap.json")))   # from cap_objects.py

# ---- palettes
pu = table(8, "PowerUp_Palettes"); PU = FILE(8, find(8, pu))
PALS = {}
for k, (key, label) in enumerate([("mario", "Mario"), ("luigi", "Luigi"), ("fire", "Fire"), (None, None), ("frog", "Frog"), ("tanooki", "Tanooki"), ("hammer", "Hammer"), ("statue", "Statue")]):
    if key: PALS[f"pu.{key}"] = {"offset": PU + 4 * k + 1, "label": f"{label} colors"}
TILESETS = [(1, "plains", "Plains", "PalSet_Plains"), (2, "fort", "Fortress", "PalSet_Fort"), (3, "hills", "Hills & underground", "PalSet_HillsUnder"),
            (4, "highup", "High up", "PalSet_HighUp"), (5, "plant", "Pipe plant world", "PalSet_Plant"), (6, "water", "Water", "PalSet_Water"),
            (9, "desert", "Desert", "PalSet_Desert"), (10, "airship", "Airship", "PalSet_Airship"), (11, "giant", "Giant world", "PalSet_Giant"),
            (12, "ice", "Ice", "PalSet_Ice"), (13, "sky", "Sky", "PalSet_Sky"), (8, "pipemaze", "Pipe maze", "PalSet_PipeMaze"), (7, "toad", "Toad house", "PalSet_Toad")]
AREAS = {}
for ts, key, label, lab in TILESETS:
    t = table(27, lab, 192); off = FILE(27, find(27, t))
    AREAS[key] = {"label": label, "sky": f"{t[0]:02X}"}
    for n in range(4): PALS[f"{key}.{n}"] = {"offset": off + 128 + 4 * n + 1, "label": f"{label} · sprite palette {n}"}
    for n in range(4): PALS[f"{key}.bg{n}"] = {"offset": off + 4 * n + 1, "label": f"{label} · background palette {n}"}
    PALS[f"{key}.sky"] = {"offset": off, "count": 1, "label": f"{label} · backdrop"}

# ---- players
def tok(idx, h=False, v=False): return f"{idx:02X}" + ("h" if h else "") + ("v" if v else "")
SLOT = [4, 8, 9, 10]   # chr_banks entry for Player_FramePageOff 0..3 (entry 4 = the $1000 bank the game switches)
players = []
for suit, oname, pal in [(0, "Small Mario", ["pu.mario", "pu.luigi"]), (1, "Super Mario", ["pu.mario", "pu.luigi"]), (2, "Fire Mario", ["pu.fire"]),
                         (3, "Raccoon Mario", ["pu.mario", "pu.luigi"]), (4, "Frog Mario", ["pu.frog"]), (5, "Tanooki Mario", ["pu.tanooki", "pu.statue"]),
                         (6, "Hammer Mario", ["pu.hammer"])]:
    frames = {}
    for name, f in player.SUIT_FRAMES[suit]:
        if name == "grow" or (suit in (3, 5) and name in ("skid", "slide")): continue
        if name == "statue" and suit != 5: continue
        spr, _ = player.oam(f, suit); e = SLOT[player.PAGEOFF[f]]; sp = []
        for t, dx, dy, at in spr:
            top = e * 64 + (t & 0x3E); h = bool(at & 0x40)
            sp += [[tok(top, h), dx - 8, dy - 32, None], [tok(top + 1, h), dx - 8, dy - 24, None]]
        frames[name] = {"sprites": sp}
    r = player.ROOT[suit]
    clips = {}
    def clip(n, names, d):
        if all(x in frames for x in names): clips[n] = [[x, d] for x in names]
    clip("walk", ["stand", "walk"] if suit == 0 else ["stand", "walk 1", "walk 2", "walk 1"], 6)
    clip("run", ["run 1", "run 2"] if suit == 0 else ["run 1", "run 2", "run 3", "run 2"], 3)
    clip("swim", ["swim 1", "swim 2", "swim 3"], 8); clip("fly", ["fly 1", "fly 2", "fly 3", "fly 2"], 4)
    clip("tail spin", ["tail 1", "tail 2", "tail 3", "tail 4"], 4); clip("hop", ["hop 1", "hop 2", "hop 3"], 6); clip("throw", ["throw 1", "throw 2"], 6)
    o = {"name": oname, "group": "Mario & Luigi", "home": "plains", "palette": pal, "chr_banks": [0, 0, 0, 0, r, 4, 4, 4, r + 1, r + 2, r + 3], "frames": frames, "clips": clips}
    if len(pal) == 2: o["variant_labels"] = ["Mario", "Luigi"] if pal[1] == "pu.luigi" else ["Tanooki", "Statue"]
    o["note"] = {0: "Small Mario shares his tiles with Frog Mario's swimming frames (same graphics page).",
                 1: "Super, Fire and Hammer Mario mostly share one graphics page, so painting Super Mario also changes Fire Mario.",
                 2: "Fire Mario is Super Mario's drawing in the fire colors, plus two throwing frames.",
                 5: "Tanooki Mario is his own drawing; the Statue colors are what he turns into."}.get(suit, "Luigi uses the same drawings in his own colors.")
    players.append(o)

# ---- enemies and items (captured by spawning each one; see cap_objects.py)
PICK = [  # (id, name, group, max frames)
    (0x0D, "Super Mushroom", "Items", 1), (0x0B, "1-Up Mushroom", "Items", 1), (0x19, "Fire Flower", "Items", 1), (0x1E, "Super Leaf", "Items", 2),
    (0x0C, "Starman", "Items", 1),
    (0x72, "Goomba", "Enemies", 2), (0x73, "Paragoomba", "Enemies", 4), (0x6C, "Koopa Troopa (green)", "Enemies", 2), (0x6D, "Koopa Troopa (red)", "Enemies", 2),
    (0x6E, "Koopa Paratroopa (green)", "Enemies", 4), (0x6F, "Koopa Paratroopa (red)", "Enemies", 4), (0x70, "Buzzy Beetle", "Enemies", 2), (0x71, "Spiny", "Enemies", 2),
    (0x84, "Spiny egg", "Enemies", 2), (0x9F, "Para-Beetle", "Enemies", 2), (0xA0, "Piranha Plant (green)", "Enemies", 2), (0xA2, "Piranha Plant (red)", "Enemies", 2),
    (0xA6, "Venus Fire Trap", "Enemies", 2), (0x2A, "Ptooie", "Enemies", 4), (0x78, "Bullet Bill", "Enemies", 1), (0x55, "Bob-omb", "Enemies", 2),
    (0x2F, "Boo", "Enemies", 2), (0x45, "Hot Foot", "Enemies", 4), (0x33, "Nipper", "Enemies", 4), (0x3F, "Dry Bones", "Enemies", 2), (0x89, "Chain Chomp", "Enemies", 2),
    (0x62, "Blooper", "Enemies", 2), (0x76, "Cheep Cheep", "Enemies", 2), (0x2D, "Big Bertha", "Enemies", 4), (0x8A, "Thwomp", "Enemies", 2),
    (0x9E, "Podoboo", "Enemies", 3), (0x59, "Fire Snake", "Enemies", 4), (0x29, "Spike", "Enemies", 4), (0x67, "Lava Lotus", "Enemies", 2),
    (0xAD, "Rocky Wrench", "Enemies", 4), (0xAF, "Angry Sun", "Enemies", 2), (0x83, "Lakitu", "Enemies", 4),
    (0x81, "Hammer Bro", "Bros", 3), (0x82, "Boomerang Bro", "Bros", 3), (0x87, "Fire Bro", "Bros", 3), (0x86, "Sledge Bro", "Bros", 3),
    (0x7C, "Big Goomba", "Giant Land", 2), (0x7A, "Big Koopa (green)", "Giant Land", 2), (0x7B, "Big Koopa (red)", "Giant Land", 2),
    (0x7D, "Big Piranha (green)", "Giant Land", 2), (0x7F, "Big Piranha (red)", "Giant Land", 2),
    (0x4B, "Boom Boom", "Bosses", 6), (0x0E, "Koopaling", "Bosses", 8), (0x18, "Bowser", "Bosses", 6), (0x34, "Toad", "Friends", 2),
]
def objects():
    out = []
    for oid, name, grp, nmax in PICK:
        cap = CAP[str(oid)]; frames, seen, banks0 = {}, set(), None
        for f in cap["frames"]:
            spr = [s for s in f["spr"] if abs(s[1]) <= 64 and -80 <= s[2] <= 48]                # drop strays
            if any(not s[3] & 0x20 for s in spr): spr = [s for s in spr if not s[3] & 0x20]    # and pipe masks (behind-background sprites)
            if not spr: continue
            key = tuple(sorted((t, a & 0xC3) for t, _, _, a in spr))
            if key in seen: continue
            used = {(((t & 1) * 0x1000 + (t & 0xFE) * 16) >> 10) for t, *_ in spr} | {(((t & 1) * 0x1000 + (t & 0xFE) * 16 + 16) >> 10) for t, *_ in spr}
            b = f["banks"]; slots = [b[0], b[0] + 1, b[1], b[1] + 1, b[2], b[3], b[4], b[5]]
            if banks0 is None: banks0 = slots; uslots = used
            elif any(slots[u] != banks0[u] for u in used if u in uslots or True): continue   # same graphics only
            uslots = uslots | used; seen.add(key)
            frames[f"frame {len(frames) + 1}"] = spr
            if len(frames) >= nmax: break
        if not frames: print("skip", name); continue
        pals = [a & 3 for spr in frames.values() for *_, a in spr]; main = max(set(pals), key=pals.count)
        for k, spr in list(frames.items()):
            sp = []
            for t, dx, dy, a in spr:
                top = (t & 1) * 0x100 + (t & 0xFE); h, v = bool(a & 0x40), bool(a & 0x80)
                p = None if (a & 3) == main else a & 3
                a1, a2 = (top + 1, top) if v else (top, top + 1)
                sp += [[tok(a1, h, v), dx, dy, p], [tok(a2, h, v), dx, dy + 8, p]]
            frames[k] = {"sprites": sp}
        o = {"name": name, "group": grp, "home": "plains", "palette": [main], "chr_banks": banks0, "frames": frames,
             "clips": {"move": [[k, 8] for k in frames]} if len(frames) > 1 else {}}
        out.append(o)
    return out

import blocks
def block_objects():
    out = []
    for ts, key, label, _ in TILESETS:
        if ts not in blocks.LAYOUT: continue
        banks, frames = blocks.tileset_blocks(ts)
        out.append({"name": f"{label} tiles", "category": "blocks", "group": "Level tiles", "home": key, "palette": ["bg0"], "chr_banks": banks, "frames": frames,
                    "note": "Every 16×16 tile this kind of level can use, by palette. Animated tiles (? blocks, coins, the munchers) have 4 copies the game cycles through; this paints the first."})
    return out

PROFILE = {"format": "nes-sprite-profile/1", "game": "Super Mario Bros. 3 (USA) (Rev 1)", "objects_label": "Sprites",
           "rom": {"size": len(ROM), "chr_offset": 0x10 + 32 * 0x2000,
                   "check": [[0, ROM[0:6].hex().upper()], [PU, ROM[PU:PU + 8].hex().upper()],
                             [FILE(29, find(29, table(29, "Player_PUpRootPage"))), bytes(table(29, "Player_PUpRootPage")).hex().upper()]]},
           "areas": AREAS, "palettes": PALS, "objects": players + objects() + block_objects()}
import mech
PROFILE["mechanics"] = mech.mechanics(); PROFILE["mechanics_presets"] = mech.presets()
if __name__ == "__main__":
    s = json.dumps(PROFILE, separators=(",", ":"), ensure_ascii=False)
    print(len(PROFILE["objects"]), "objects,", len(s), "bytes")
    if os.environ.get("WRITE_HTML"):
        p = os.environ.get("NES_HTML", os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../nes.html")); h = open(p).read()
        line = "const SMB3_PROFILE = " + s + ";"
        if "const SMB3_PROFILE = " in h: h = re.sub(r"const SMB3_PROFILE = .*?;\n", lambda m: line + "\n", h, count=1)
        else:
            i = h.index("const BUILTIN_PROFILES = [")
            h = h[:i] + "// Super Mario Bros. 3 (USA) Rev 1 (PRG1): players from Player_Draw's tables (Southbird disassembly), enemies and items\n// as the game draws them when spawned in cynes (dev/gen_smb3). Built from your own ROM; nothing from the game is in the repo.\n" + line + "\n" + h[i:]
            h = h.replace("const BUILTIN_PROFILES = [SMB_PROFILE, MM3_PROFILE, SMB2_PROFILE, CONTRA_PROFILE, CV_PROFILE, ZELDA_PROFILE];",
                          "const BUILTIN_PROFILES = [SMB_PROFILE, MM3_PROFILE, SMB2_PROFILE, SMB3_PROFILE, CONTRA_PROFILE, CV_PROFILE, ZELDA_PROFILE];")
        open(p, "w").write(h); print("wrote", p)
