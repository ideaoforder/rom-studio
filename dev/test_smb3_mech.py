"""SMB3 mechanics: build variants through the page (Ruby parity + round trip), then measure them in cynes. Needs SMB3_ROM."""
import os, sys, json, zipfile, subprocess, shutil
from playwright.sync_api import sync_playwright
import cynes
DEV = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(DEV); T = f"{DEV}/smb3_mech_test"
shutil.rmtree(T, ignore_errors=True); os.makedirs(T)
ROM = os.environ.get("SMB3_ROM") or sys.exit("Set SMB3_ROM")
C = cynes; R, A, B, S, U = C.NES_INPUT_RIGHT, C.NES_INPUT_A, C.NES_INPUT_B, C.NES_INPUT_START, C.NES_INPUT_UP
# RAM (Southbird disassembly): Player_Y/YHi, XVel, Suit, Lives, World_Map_Power, FlyTime, Power, FlashInv, QueueSuit, IsDying
PY, PYH, XVEL, SUIT, LIVES, MAPPOW, FLY, POWER, FLASH, QSUIT = 0xA2, 0x87, 0xBD, 0xED, 0x736, 0x746, 0x56E, 0x3DD, 0x552, 0x578
errors = []; checks = {}
def build(pw, settings, tag):
    ctx = pw.new_context(accept_downloads=True); ctx.route("https://fonts.**/**", lambda r: r.abort())
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.add_init_script("try{localStorage.clear()}catch(e){}")
    pg.goto(f"file://{REPO}/nes.html"); pg.wait_for_timeout(500); pg.set_input_files("#fRom", ROM); pg.wait_for_timeout(900)
    pg.evaluate("(m) => { S.mech = m; persist(); }", settings)
    with pg.expect_download() as d: pg.click("#btnSave"); pg.click("#dlGo")
    z1 = f"{T}/{tag}.zip"; d.value.save_as(z1); x = f"{T}/{tag}"; zipfile.ZipFile(z1).extractall(x)
    name = json.load(open(f"{x}/config.json"))["output"]; js = open(f"{x}/{name}", "rb").read()
    subprocess.run(["ruby", f"{REPO}/tools/smb_patcher.rb", "build", f"{x}/config.json"], capture_output=True, check=True)
    parity = open(f"{x}/{name}", "rb").read() == js
    pg2 = ctx.new_page(); pg2.goto(f"file://{REPO}/nes.html"); pg2.wait_for_timeout(500); pg2.set_input_files("#fProj", z1); pg2.wait_for_timeout(1300)
    with pg2.expect_download() as d: pg2.click("#btnSave"); pg2.click("#dlGo")
    z2 = f"{T}/{tag}_re.zip"; d.value.save_as(z2)
    same = {n: zipfile.ZipFile(z1).read(n) for n in zipfile.ZipFile(z1).namelist()} == {n: zipfile.ZipFile(z2).read(n) for n in zipfile.ZipFile(z2).namelist()}
    ctx.close(); path = f"{T}/{tag}.nes"; open(path, "wb").write(js)
    return path, parity, same
def run(nes, n, k=0):
    for _ in range(n): nes.controller = k; nes.step(1)
def boot(path):   # title -> 1 player -> World 1 map
    nes = cynes.NES(path); run(nes, 300); run(nes, 4, S); run(nes, 120); run(nes, 4, S); run(nes, 400); return nes
def level(path):  # map: START -> right -> up onto 1-1, A
    nes = boot(path)
    for k in (R, 0, U, 0): run(nes, 6, k); run(nes, 70)
    run(nes, 6, A); run(nes, 400); return nes
Y = lambda nes: (nes[PYH] * 256 + nes[PY]) if nes[PYH] < 128 else nes[PY] - 256
def safe(nes, n, k):
    for _ in range(n): nes[FLASH] = 0x20; run(nes, 1, k)
def jump(path):        # standing jump, A held: pixels risen
    nes = level(path); y0 = Y(nes); best = y0
    for _ in range(60): nes[FLASH] = 0x20; run(nes, 1, A); best = min(best, Y(nes))
    return y0 - best
def fall(path):        # frames from the top of a tap-jump back to the ground
    nes = level(path); y0 = Y(nes); safe(nes, 4, A); n = 0
    while Y(nes) < y0 and n < 200: safe(nes, 1, 0); n += 1
    return n
def top(path):         # fastest X speed running right with B for 4 s
    nes = level(path); m = 0
    for _ in range(240): nes[FLASH] = 0x20; run(nes, 1, R | B); v = nes[XVEL]; m = max(m, v if v < 128 else 0)
    return m
def goomba(path):      # walk into 1-1's first Goomba as Super Mario
    nes = level(path); nes[QSUIT] = 2; run(nes, 80); run(nes, 200, R); return nes[SUIT]
def fly(path):         # Raccoon run-and-flap for 4 s: highest point (screen y, lower = higher)
    nes = level(path); ys = []
    for t in range(240): nes[FLASH] = 0x20; run(nes, 1, R | B | (A if t % 6 < 3 else 0)); ys.append(Y(nes))
    return min(ys), nes[FLY]
def stop(path):        # run right with B, let go: frames until stopped, and whether it stays stopped
    nes = level(path)
    for _ in range(70): nes[FLASH] = 0x20; run(nes, 1, R | B)
    vs = []
    for _ in range(120): nes[FLASH] = 0x20; run(nes, 1); vs.append(nes[XVEL])
    return vs.index(0) if 0 in vs else None, all(v == 0 for v in vs[-30:])
with sync_playwright() as p:
    pw = p.chromium.launch()
    v = {tag: build(pw, st, tag) for tag, st in [("base", {}), ("jump150", {"jump": 150}), ("grav50", {"gravity": 50}), ("speed150", {"speed": 150}),
         ("inv", {"invincible": True}), ("kit", {"startlives": 9, "startsuit": 3, "lives": True}), ("pwing", {"startsuit": 3, "pwing": True}), ("racc", {"startsuit": 3}), ("grip2", {"friction": 200}), ("grip3", {"friction": 300})]}
P = {k: x[0] for k, x in v.items()}
j0, j1 = jump(P["base"]), jump(P["jump150"]); checks[f"jump 150%: {j0} -> {j1} px"] = j1 > j0 * 1.3
f0, f1 = fall(P["base"]), fall(P["grav50"]); checks[f"gravity 50%: tap-jump airtime {f0} -> {f1} frames"] = f1 > f0 * 1.2
s0, s1 = top(P["base"]), top(P["speed150"]); checks[f"run speed 150%: top X speed {s0} -> {s1}"] = s1 > s0 * 1.2
g0, g1 = goomba(P["base"]), goomba(P["inv"]); checks[f"invincible: Super Mario after the Goomba is suit {g1} (normally {g0})"] = g0 == 0 and g1 == 1
k = boot(P["kit"]); kl, km = k[LIVES], k[MAPPOW]; checks[f"new game: {kl} lives, map power {km} (Raccoon)"] = kl == 9 and km == 3
(h0, _), (h1, ft) = fly(P["racc"]), fly(P["pwing"]); checks[f"P-Wing levels: endless fly time ({ft}), flying up to y {h1} (without: {h0})"] = ft == 255 and h1 < h0 - 100
(t0, _), (t2, ok2), (t3, ok3) = stop(P["base"]), stop(P["grip2"]), stop(P["grip3"])
checks[f"friction: stops in {t0} -> {t2} (grippy) -> {t3} frames (super grippy), and stays stopped"] = t0 and t2 and t3 and t3 < t2 < t0 * 0.7 and ok2 and ok3
checks["Ruby parity + reopen round trip for every variant"] = all(x[1] and x[2] for x in v.values())
for k_, ok in checks.items(): print(("PASS " if ok else "FAIL ") + k_)
print("errors:", errors or "none")
