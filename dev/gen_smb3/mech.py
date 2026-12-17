"""SMB3 mechanics knobs: byte patterns located in your ROM (offsets checked against the disassembly's code)."""
import re, math
from asm import ROM, RAM, table, find
def at(hexs, n=1):
    p = bytes.fromhex(hexs.replace(" ", "")); hits = [m.start() for m in re.finditer(re.escape(p), ROM[:0x40010])]
    assert len(hits) == n, (hexs, [hex(h) for h in hits]); return hits[0]
w = lambda name: f"{RAM[name] & 255:02X} {RAM[name] >> 8:02X}"
def mechanics():
    hurt = at(f"AD {w('Player_FlashInv')} 0D {w('Player_Statue')} 0D {w('Player_StarInv')}")       # Player_GetHurt: LDA FlashInv / ORA Statue / ORA StarInv ...
    lives = at("DE 36 07 30")                                                                            # DEC Player_Lives,X / BMI (game over)
    start_lives = at("A9 04 8D 36 07 8D 37 07") + 1                                                     # new game: LDA #4 / STA Player_Lives(+1)
    suit1 = at("A9 00 8D 46 07 8D 47 07") + 1; suit2 = at("A9 00 9D 46 07") + 1                          # World_Map_Power = 0 (both title paths)
    pwing = at(f"AD {w('Map_Power_Disp')} C9 08 D0") + 5                                                 # level start: BNE unless P-Wing
    jump = at("07 06 05 04 03 02 01 01 01 C8 00 02 04 08") + 9                                            # Player_RootJumpVel (-$38)
    yv = RAM["Player_YVel"]; g5 = at(f"A0 05 A5 {yv:02X} C9 E0") + 1; g1 = g5 + 0x11                       # mid-air gravity: Y=5, or 1 while rising with A held
    assert ROM[g1 - 1:g1 + 1] == b"\xA0\x01"
    walk = at(f"A0 18 24 {RAM['Pad_Holding']:02X} 50") + 1
    run = at(f"A0 28 AD {w('Player_Power')} C9 7F") + 1; power = run + 9; assert ROM[power - 1:power + 1] == b"\xA0\x38"
    cap = at(f"A2 00 A0 40 A5 {RAM['Player_XVel']:02X} 10 07 A0 C0 49 FF 18 69 01 85 0F C9 40")   # Player_ApplyXVelocity: the $40 speed cap
    caps = [cap + 3, cap + 9, cap + 18]
    fr = friction()
    lives_k = [
      {"id": "invincible", "label": "Invincible", "kind": "toggle", "help": "Enemies can't hurt Mario. Falling in a pit or lava still costs a life.",
       "patches": [{"offset": hurt, "hex": "60"}]},
      {"id": "lives", "label": "Infinite lives", "kind": "toggle", "help": "Losing a life doesn't count down.", "patches": [{"offset": lives, "hex": "BD"}]},
      {"id": "startlives", "label": "Lives at the start", "kind": "number", "offset": start_lives, "min": 1, "max": 99, "help": "Normally 4."},
      {"id": "startsuit", "label": "Start a new game as", "kind": "choice", "offset": suit1, "also": [suit2], "default": 0,
       "help": "The power-up Mario and Luigi have on the World 1 map. Losing it works as usual.",
       "options": [{"value": v, "label": l} for v, l in enumerate(["Small Mario", "Super Mario", "Fire Mario", "Raccoon Mario", "Frog Mario", "Tanooki Mario", "Hammer Mario"])]},
      {"id": "pwing", "label": "Every level is a P-Wing level", "kind": "toggle",
       "help": "Each level starts with the P meter full and endless flight, as if you'd used a P-Wing. You still need the Raccoon or Tanooki suit to fly.",
       "patches": [{"offset": pwing, "hex": "EAEA"}]},
      {"id": "jump", "label": "Jump height", "kind": "percent", "values": [50, 75, 100, 125, 150, 200], "default": 100,
       "help": "How high Mario jumps (running jumps get the same little boost as before).", "bytes": [{"offset": jump, "n": 1, "mode": "sqrt", "signed": True, "max": 127}]},
      {"id": "gravity", "label": "Gravity", "kind": "percent", "values": [25, 50, 75, 100, 150, 200], "default": 100,
       "help": "How hard Mario falls. Low = floaty.", "bytes": [{"offset": g5, "n": 1, "mode": "mul", "min": 1}, {"offset": g1, "n": 1, "mode": "mul", "min": 1}]},
      {"id": "speed", "label": "Run speed", "kind": "percent", "values": [75, 100, 125, 150], "default": 100,
       "help": "Top walking, running and full-P-meter speed (the speed cap rises to match).",
       "bytes": [{"offset": o, "n": 1, "mode": "mul", "signed": True, "max": 127} for o in [walk, run, power] + caps]},
      fr,
    ]
    return lives_k
def presets():
    return {"Super Mario": {"invincible": True, "lives": True, "startsuit": 3},
            "Moon jump": {"jump": 150, "gravity": 50},
            "Fly forever": {"startsuit": 5, "pwing": True, "invincible": True}}

FRICTION = [(100, "Slippery (normal)"), (150, "A bit grippy"), (200, "Grippy"), (300, "Super grippy")]
def friction():
    """Player_XAccelMain / Player_XAccelPseudoFrac (bank 8): per suit, with and without B, columns F (stopping), N, S (skid).
    Speed changes by Main + (carry from PseudoFrac + Counter_Wiggly) each frame, so stopping averages Main + Frac/256
    (-0.625 px/16 a frame for most suits). We scale that, keeping it under 2 (at exactly 2 the speed bounces between
    +1 and -1 instead of settling at 0), and scale the skid (turning around) rate with it. Ice rows are left alone."""
    main, frac = table(8, "Player_XAccelMain", 56), table(8, "Player_XAccelPseudoFrac", 56)
    bank8 = 0x10 + 8 * 0x2000
    m_off = bank8 + find(8, [b & 255 for b in main]); f_off = bank8 + find(8, frac)
    opts = []
    for pct, label in FRICTION:
        patches = []
        for row in range(7):
            for col in (0, 4):
                i = row * 8 + col; d = -main[i] * 256 - frac[i]         # stopping rate, 1/256ths of a speed unit a frame
                d = min(round(d * pct / 100), 480); m = -math.ceil(d / 256)
                if pct != 100:
                    patches += [{"offset": m_off + i, "hex": f"{m & 255:02X}"}, {"offset": f_off + i, "hex": f"{(-m * 256 - d) & 255:02X}"},
                                {"offset": m_off + i + 2, "hex": f"{round(main[i + 2] * pct / 100):02X}"}]
        opts.append({"value": pct, "label": label, "patches": patches})
    return {"id": "friction", "label": "Friction", "kind": "choice", "default": 100, "options": opts,
            "help": "How quickly Mario stops when you let go, and how fast he turns around. Ice is still icy."}
