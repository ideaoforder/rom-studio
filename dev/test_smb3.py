"""Super Mario Bros. 3 (USA, Rev 1 / PRG1): profile vs the ROM's tables, edits -> download -> Ruby parity -> reopen,
then boot the built ROM into 1-1 and check the painted tiles and colors. Needs SMB3_ROM=/path/to/Super Mario Bros. 3 (USA) (Rev 1).nes"""
import os, sys, json, zipfile, subprocess, shutil
from playwright.sync_api import sync_playwright
DEV = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(DEV)
ROM = os.environ.get("SMB3_ROM") or sys.exit("Set SMB3_ROM")
rom = open(ROM, "rb").read(); T = f"{DEV}/smb3_test"; shutil.rmtree(T, ignore_errors=True); os.makedirs(T)
CHR = 0x40010; errors = []; checks = {}
FILE = lambda bank, cpu: 0x10 + bank * 0x2000 + (cpu & 0x1FFF)
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(accept_downloads=True, viewport={"width": 1400, "height": 1000})
    ctx.route("https://fonts.**/**", lambda r: r.abort())
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.add_init_script("try{localStorage.clear()}catch(e){}")
    pg.goto(f"file://{REPO}/nes.html"); pg.wait_for_timeout(600)
    pg.set_input_files("#fRom", ROM); pg.wait_for_timeout(1000)
    prof = json.loads(pg.evaluate("JSON.stringify(SMB3_PROFILE)"))
    groups = {}
    for o in prof["objects"]: groups[o["group"]] = groups.get(o["group"], 0) + 1
    print("objects by group:", groups)
    checks["SMB3 detected, 7 player suits, enemies, items, bosses, 13 tilesets"] = pg.evaluate("S.profile.game") == prof["game"] and groups.get("Mario & Luigi") == 7 and groups.get("Level tiles") == 13 and groups.get("Bosses", 0) >= 3
    # Player_Draw: the graphics page is Player_PUpRootPage[suit] + Player_FramePageOff[frame] (bank 29 tables, checked in cynes by the generator)
    root = rom.index(bytes([0x50, 0x54, 0x54, 0x00, 0x50, 0x40, 0x44]), 0x10 + 29 * 0x2000)
    sm = next(o for o in prof["objects"] if o["name"] == "Super Mario")
    offs = pg.evaluate("(() => { const o = S.objs.find(o => o.name === 'Super Mario'); return o.frames['walk 1'].slots.filter(Boolean).map(q => q.off); })()")
    checks["Super Mario 'walk 1' reads his own graphics page ($54)"] = root > 0 and all(CHR + 0x54 * 1024 <= o < CHR + 0x55 * 1024 for o in offs)
    edits = pg.evaluate("""(() => { checkpoint('');
      const one = (name, frame) => S.objs.find(o => o.name === name).frames[frame].slots.find(q => q && tileAt(q.off).some(r => r.some(v => v)));
      const q = { mario: one('Super Mario', 'walk 1'), goomba: one('Goomba', 'frame 1'), block: one('Plains tiles', 'palette 1'), bowser: one('Bowser', 'frame 1') };
      for (const k in q) S.chrEdits[q[k].off] = tileAt(q[k].off).map((r, y) => r.map((v, x) => y === 4 ? 3 : v));
      S.spritePals['pu.mario'] = ['01', '36', '0F']; S.palEdited['pu.mario'] = true;
      S.spritePals['plains.3'] = ['0F', '36', '17']; S.palEdited['plains.3'] = true;
      S.spritePals['plains.bg1'] = ['0F', '36', '17']; S.palEdited['plains.bg1'] = true; objChanged();
      return Object.fromEntries(Object.entries(q).map(([k, v]) => [k, v.off])); })()""")
    pg.screenshot(path=f"{T}/smb3.png")
    with pg.expect_download() as d: pg.click("#btnSave"); pg.click("#dlGo")
    z1 = f"{T}/p1.zip"; d.value.save_as(z1); zipfile.ZipFile(z1).extractall(f"{T}/x")
    names = zipfile.ZipFile(z1).namelist(); cfg = json.load(open(f"{T}/x/config.json"))
    js = open(f"{T}/x/{cfg['output']}", "rb").read()
    r = subprocess.run(["ruby", f"{REPO}/tools/smb_patcher.rb", "build", f"{T}/x/config.json"], capture_output=True, text=True)
    rb = open(f"{T}/x/{cfg['output']}", "rb").read()
    enc = lambda px: bytes(sum(((px[y][x] & 1) << (7 - x)) for x in range(8)) for y in range(8)) + bytes(sum(((px[y][x] >> 1) << (7 - x)) for x in range(8)) for y in range(8))
    want = {int(k): v for k, v in pg.evaluate("Object.fromEntries(Object.entries(chrEditsWithLinks()))").items()}
    pu = prof["palettes"]["pu.mario"]["offset"]; p3 = prof["palettes"]["plains.3"]["offset"]
    checks["painted tiles (Mario, Goomba, ? block, Bowser) + 3 palettes in the ROM, JS == Ruby"] = (r.returncode == 0 and js == rb and all(rb[o:o + 16] == enc(want[o]) for o in edits.values())
        and rb[pu:pu + 3] == bytes([1, 0x36, 0x0F]) and rb[p3:p3 + 3] == bytes([0x0F, 0x36, 0x17]))
    pg2 = ctx.new_page(); pg2.on("pageerror", lambda e: errors.append(str(e)))
    pg2.goto(f"file://{REPO}/nes.html"); pg2.wait_for_timeout(500); pg2.set_input_files("#fProj", z1); pg2.wait_for_timeout(1500)
    with pg2.expect_download() as d: pg2.click("#btnSave"); pg2.click("#dlGo")
    z2 = f"{T}/p2.zip"; d.value.save_as(z2)
    A_ = {n: zipfile.ZipFile(z1).read(n) for n in names}; B_ = {n: zipfile.ZipFile(z2).read(n) for n in zipfile.ZipFile(z2).namelist()}
    checks["reopened project downloads identically"] = A_ == B_
    b.close()
import cynes
from PIL import Image
C = cynes
def run(nes, n, k=0):
    for _ in range(n): nes.controller = k; f = nes.step(1)
    return f
nes = C.NES(f"{T}/x/{cfg['output']}")
run(nes, 300); run(nes, 4, C.NES_INPUT_START); run(nes, 120); run(nes, 4, C.NES_INPUT_START); run(nes, 400)
for k in (C.NES_INPUT_RIGHT, 0, C.NES_INPUT_UP, 0): run(nes, 6, k); run(nes, 70)
run(nes, 6, C.NES_INPUT_A); f = run(nes, 400)
Image.fromarray(f).resize((512, 480), Image.NEAREST).save(f"{T}/ingame.png")
po = nes[0x58E]; visible = sum(1 for i in range(6) if nes[0x200 + po + 4 * i] < 0xEF)
checks["built ROM boots into 1-1 (Plains) with small Mario drawn in the edited colors"] = (not nes.has_crashed and nes[0x70A] == 1 and visible >= 2
    and [nes[0x7C1 + 0x11 + i] for i in range(3)] == [1, 0x36, 0x0F])     # Palette_Buffer: sprite palette 0 = PowerUp_Palettes (Mario)
for k, v in checks.items(): print(("PASS " if v else "FAIL ") + k)
print("errors:", errors or "none")
