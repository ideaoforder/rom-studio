"""SMB player mode: the game's own Mario & Luigi (default, a Sprites object) vs your own rigged character.
Checks: default build changes nothing; painting/recoloring Mario builds the same in JS and Ruby and reopens identically;
switching to the rig and back keeps both; a save from before the choice opens as the rigged character, byte for byte."""
import os, json, zipfile, subprocess, shutil
from devpaths import REPO, ROM_PATH, JSYAML
from playwright.sync_api import sync_playwright
T = os.path.join(os.path.dirname(os.path.abspath(__file__)), "player_test"); shutil.rmtree(T, ignore_errors=True); os.makedirs(T)
orig = open(ROM_PATH, "rb").read(); errors = []; checks = {}
def download(pg, tag):
    with pg.expect_download() as d: pg.click("#btnSave"); pg.click("#dlGo")
    z = f"{T}/{tag}.zip"; d.value.save_as(z); x = f"{T}/{tag}"; zipfile.ZipFile(z).extractall(x)
    cfg = json.load(open(f"{x}/config.json")); js = open(f"{x}/{cfg['output']}", "rb").read()
    subprocess.run(["ruby", f"{REPO}/tools/smb_patcher.rb", "build", f"{x}/config.json"], capture_output=True, check=True)
    return cfg, js, open(f"{x}/{cfg['output']}", "rb").read() == js, z
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 1400, "height": 1000}, accept_downloads=True)
    ctx.route("https://cdnjs.cloudflare.com/**/js-yaml.min.js", lambda r: r.fulfill(path=JSYAML, content_type="text/javascript"))
    ctx.route("https://fonts.**/**", lambda r: r.abort())
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(f"file://{REPO}/nes.html"); pg.evaluate("try{localStorage.clear()}catch(e){}"); pg.reload(); pg.wait_for_timeout(600)
    pg.set_input_files("#fRom", ROM_PATH); pg.wait_for_timeout(600)
    checks["default: the game's Mario & Luigi on Sprites, no Player tab"] = pg.evaluate("[S.playerMode, S.tab, $('#tabPlayer').hidden, S.objs[0].name]") == ["original", "objects", True, "Mario & Luigi"]
    cfg, js, par, _ = download(pg, "plain")
    checks["default build is the untouched ROM, no rig in the project (JS == Ruby)"] = js == orig and par and "rig" not in cfg and cfg.get("player") == "original"
    # paint with the mouse on big walk 1, recolor Mario
    cv = pg.locator("#oframes canvas").first; bb = cv.bounding_box(); pg.keyboard.press("1")
    for fx, fy in [(.4, .3), (.5, .5)]: pg.mouse.click(bb["x"] + bb["width"] * fx, bb["y"] + bb["height"] * fy)
    pg.evaluate("() => { checkpoint(''); S.spritePals['player.mario'] = ['01','27','18']; S.palEdited['player.mario'] = true; persist(); renderObjects(); }")
    cfg, painted, par, z = download(pg, "paint")
    diff = [i for i in range(len(painted)) if painted[i] != orig[i]]
    checks["painted Mario: CHR + palette $05E8 change, JS == Ruby"] = par and 0x05E8 in diff and any(0x8010 <= i < 0x9010 for i in diff) and all(i == 0x05E8 or 0x8010 <= i < 0x9010 for i in diff)
    p2 = ctx.new_page(); p2.goto(f"file://{REPO}/nes.html"); p2.wait_for_timeout(500); p2.set_input_files("#fProj", z); p2.wait_for_timeout(900)
    _, again, _, _ = download(p2, "reopen"); checks["reopened project builds identically, still the game's Mario"] = again == painted and p2.evaluate("S.playerMode") == "original"
    pg.click("button:has-text('Make your own character instead')"); pg.wait_for_timeout(400)
    checks["switch: Player tab, Mario object left out"] = pg.evaluate("[S.playerMode, S.tab, $('#tabPlayer').hidden, S.objs.some(o => o.player)]") == ["custom", "player", False, False]
    cfg, custom, par, _ = download(pg, "custom")
    checks["own character: rig in the project, JS == Ruby"] = par and "rig" in cfg and custom != painted
    pg.click("#btnOriginalPlayer"); pg.wait_for_timeout(400)
    _, back, _, _ = download(pg, "back"); checks["switch back keeps the painted Mario"] = back == painted
    # a save from before the choice: no playerMode -> the rigged character, built the same as now
    pg.evaluate("setPlayerMode('custom')"); pg.wait_for_timeout(300)
    old = json.loads(pg.evaluate("snap()")); old.pop("playerMode")
    _, now, _, _ = download(pg, "now")
    pg.evaluate("s => localStorage.setItem('smb-skin-bench-v1', s)", json.dumps(old)); pg.reload(); pg.wait_for_timeout(600)
    pg.set_input_files("#fRom", ROM_PATH); pg.wait_for_timeout(600)
    _, legacy, _, _ = download(pg, "legacy")
    checks["old save (no mode) opens as the rigged character, byte for byte"] = pg.evaluate("S.playerMode") == "custom" and legacy == now
    b.close()
for k, v in checks.items(): print(("PASS " if v else "FAIL ") + k)
print("errors:", errors or "none")
