"""Super Mario 64 (USA), the N64 page. Needs SM64_ROM=/path/to/Super Mario 64 (USA).z64 (.v64/.n64 work too).
Optional boot check: mupen64plus (ui-console + rice video plugin) and xvfb-run on PATH (apt install mupen64plus-ui-console
mupen64plus-video-rice mupen64plus-rsp-hle xvfb).
1. The page opens the ROM in all three byte orders; the colour slots read back the decomp's defaults; the preview
   reads Mario's model, idle pose and textures from the ROM and draws him in the current colours.
2. A preset + a hand-picked colour + pictures painted with pointer strokes -> download -> Ruby build is byte-identical -> the IPS rebuilds the same ROM.
3. Reopening the downloaded project and downloading again gives the same ROM; an untouched build is the original.
4. Both builds boot; in the attract demo, the pixels that differ are red/blue in the original and green in the edit.
5. Abilities, measured in the running game (dev/n64harness: scripted input, Mario's state read from RAM): the route
   presses through the title, picks file A and the intro text; from frame 2000 Mario jumps (A held), runs, and dies
   (health poked to nothing). Needs libmupen64plus-dev too."""
import os, sys, json, zipfile, subprocess, shutil, hashlib
from playwright.sync_api import sync_playwright
DEV = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(DEV); T = f"{DEV}/sm64_test"
ROM = os.environ.get("SM64_ROM") or sys.exit("Set SM64_ROM")
shutil.rmtree(T, ignore_errors=True); os.makedirs(T)
res, errors = [], []
def check(name, ok, info=""): res.append(bool(ok)); print("PASS" if ok else "FAIL", name, info)

raw = open(ROM, "rb").read()
order = raw[:4].hex()
z64 = raw if order == "80371240" else bytes(b for i in range(0, len(raw), 2) for b in (raw[i + 1], raw[i])) if order == "37804012" else b"".join(raw[i:i + 4][::-1] for i in range(0, len(raw), 4))
open(f"{T}/clean.z64", "wb").write(z64)
v64 = bytes(b for i in range(0, len(z64), 2) for b in (z64[i + 1], z64[i])); open(f"{T}/clean.v64", "wb").write(v64)
n64 = b"".join(z64[i:i + 4][::-1] for i in range(0, len(z64), 4)); open(f"{T}/clean.n64", "wb").write(n64)

def crc6102(rom):  # independent of the page and the Ruby tool
    M = 0xFFFFFFFF; t1 = t2 = t3 = t4 = t5 = t6 = 0xF8CA4DDC
    for i in range(0x1000, 0x101000, 4):
        d = int.from_bytes(rom[i:i + 4], "big")
        if (t6 + d) & M < t6: t4 = (t4 + 1) & M
        t6 = (t6 + d) & M; t3 ^= d; s = d & 31; r = ((d << s) | (d >> (32 - s))) & M
        t5 = (t5 + r) & M; t2 = t2 ^ r if t2 > d else t2 ^ t6 ^ d; t1 = (t1 + (t5 ^ d)) & M
    return ((t6 ^ t4 ^ t3) & M).to_bytes(4, "big") + ((t5 ^ t2 ^ t1) & M).to_bytes(4, "big")
check("independent boot checksum matches the clean ROM's header", crc6102(z64) == z64[0x10:0x18])

def apply_ips(src, patch):  # with RLE records
    out = bytearray(src); assert patch[:5] == b"PATCH"; i = 5
    while patch[i:i + 3] != b"EOF":
        off = int.from_bytes(patch[i:i + 3], "big"); n = int.from_bytes(patch[i + 3:i + 5], "big"); i += 5
        if n == 0: n = int.from_bytes(patch[i:i + 2], "big"); data = patch[i + 2:i + 3] * n; i += 3
        else: data = patch[i:i + n]; i += n
        if off + n > len(out): out.extend(b"\0" * (off + n - len(out)))
        out[off:off + n] = data
    return bytes(out)

def download(pg, tag):
    with pg.expect_download() as d: pg.click("#btnSave"); pg.click("#dlGo")
    z = f"{T}/{tag}.zip"; d.value.save_as(z); x = f"{T}/{tag}"; zipfile.ZipFile(z).extractall(x)
    cfg = json.load(open(f"{x}/config.json")); js = open(f"{x}/{cfg['output']}", "rb").read()
    r = subprocess.run(["ruby", f"{REPO}/tools/n64_build.rb", "build", f"{x}/config.json"], capture_output=True, text=True)
    return z, x, cfg, js, open(f"{x}/{cfg['output']}", "rb").read(), r

with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(accept_downloads=True, viewport={"width": 1200, "height": 900}); ctx.route("https://fonts.**/**", lambda r: r.abort())
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(f"file://{REPO}/n64/index.html"); pg.wait_for_timeout(300)
    pg.evaluate("new Promise(ok => { localStorage.clear(); const r = indexedDB.deleteDatabase('rom-studio-n64-v1'); r.onsuccess = r.onerror = r.onblocked = ok; })")
    pg.reload(); pg.wait_for_timeout(400)
    for f in ("clean.v64", "clean.n64", "clean.z64"):
        pg.set_input_files("#fRom", f"{T}/{f}"); pg.wait_for_timeout(1200)
        check(f"opens {f}", "Super Mario 64" in pg.text_content("#romChip") and pg.evaluate("S.rom.length") == 0x800000)
    slots = pg.evaluate("Object.fromEntries(S.P.colors.map(c => [c.id, orig(c)]))")
    want = {"overalls": ("0000FF", "00007F"), "cap": ("FF0000", "7F0000"), "gloves": ("FFFFFF", "7F7F7F"), "shoes": ("721C0E", "390E07"), "skin": ("FEC179", "7F603C"), "hair": ("730600", "390300")}
    check("colour slots = the decomp's Lights1 values", all(slots[k] == {"main": m, "shade": s} for k, (m, s) in want.items()), slots)

    # the preview: Mario read from the ROM (model, idle pose, textures) and drawn with the current colours
    m = pg.evaluate("[S.model.verts.length, S.model.tris.length, S.model.textures.length]")
    check("preview model read from the ROM", m == [944, 752, 5], m)
    pix = lambda: pg.evaluate("""(() => { const c = $('#mario'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, red = 0, green = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { n++; if (d[i] > 150 && d[i + 1] < 60) red++; if (d[i + 1] > 120 && d[i] < 60 && d[i + 2] < 60) green++; } return [n, red, green]; })()""")
    pg.evaluate("cancelAnimationFrame(spin); spin = -1; S.view = { yaw: -0.5, pitch: 0.12 }; renderMario()")
    before = pix()
    pg.get_by_role("button", name="Green (Luigi)").click(); pg.evaluate("renderMario()"); after = pix()
    check("preview draws Mario; the Luigi preset turns his red to green", before[0] > 6000 and before[1] > 1500 and after[2] > 1200 and after[1] < before[1] // 3, (before, after))
    pg.click("#btnUndo")
    # pictures that carry colours: the moustache and sideburns follow the hair; eye colour recolours only the irises
    setc = lambda i, h: pg.locator(".slot").nth(i).locator("input[type=color]").nth(0).evaluate(f"(e) => {{ e.value = '{h}'; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }}")
    hair_row = [c["id"] for c in pg.evaluate("S.P.colors")].index("hair")
    setc(hair_row, "#f0c020")
    tx = pg.evaluate("Object.fromEntries(Object.entries(S.textures).map(([k, v]) => [k, Array.from(N64Rom.hexWords(v))]))")
    blond = lambda w: (w & 1) == 0 or ((w >> 11) & 31) >= ((w >> 1) & 31)  # red >= blue: no dark-red/black left
    check("hair colour carries the moustache and sideburns", set(tx) == {"moustache", "sideburns"} and all(((w >> 11) & 31) > 20 for w in tx["moustache"] if w & 1) and all(blond(w) for w in tx["sideburns"]), sorted(tx))
    setc(hair_row + 1, "#20b040")
    e0 = pg.evaluate("Array.from(N64Rom.texWords(S.segs, S.P.textures.find(t => t.id === 'eyes')))"); e1 = pg.evaluate("Array.from(N64Rom.hexWords(S.textures.eyes))")
    changed_px = [(a, b) for a, b in zip(e0, e1) if a != b]
    check("eye colour changes only the blue iris pixels, to green", len(changed_px) >= 40 and all(((a >> 1) & 31) > ((a >> 11) & 31) + 7 for a, _ in changed_px) and all(((b >> 6) & 31) > ((b >> 1) & 31) for _, b in changed_px) and "eyes_half" in pg.evaluate("S.textures"), len(changed_px))
    # a hand-painted moustache stops following
    pg.click("#tabPictures"); pg.locator("#texList button").nth(5).click(); pg.evaluate("S.tool = 'fill'; S.ink = 0x003F; renderPictures()")
    bx = pg.locator("#paint").bounding_box(); w0 = pg.evaluate("S.textures.moustache"); m0 = pg.evaluate("Array.from(N64Rom.hexWords(S.textures.moustache))")
    first = next(i for i, w in enumerate(m0) if w & 1); pg.mouse.click(bx["x"] + (first % 32 + .5) * bx["width"] / 32, bx["y"] + (first // 32 + .5) * bx["height"] / 32)
    painted = pg.evaluate("S.textures.moustache"); pg.click("button[data-tab=colours]"); setc(hair_row, "#a040c0")
    check("a hand-painted moustache keeps its paint; the sideburns still follow", painted != w0 and pg.evaluate("S.textures.moustache") == painted and pg.evaluate("S.textures.sideburns") != tx and "sideburns" in pg.evaluate("S.textures"))
    for _ in range(4): pg.click("#btnUndo")
    pg.evaluate("S.tex = 0; S.redo = []; updButtons()")
    check("Undo walks back through hair, eyes and paint", pg.evaluate("Object.keys(S.textures).length + Object.keys(S.tints).length + Object.keys(S.colors).length") == 0, pg.evaluate("[S.textures, S.tints, S.colors]") if pg.evaluate("Object.keys(S.textures).length") else "")
    # characters: a name, colours and pictures; edits save into the picked one as you go
    lookNow = lambda: json.loads(pg.evaluate("JSON.stringify([S.colors, S.tints, S.textures])"))
    pg.on("dialog", lambda dl: dl.accept())
    first = pg.evaluate("[myChars().length, S.name]")
    check("opening the ROM makes a first character", first == [1, "My Mario"], first)
    pg.get_by_role("button", name="+ New").click(); pg.fill("#charName", "Test Luigi"); pg.wait_for_timeout(100)
    pg.get_by_role("button", name="Green (Luigi)").click(); setc(hair_row + 1, "#a02060"); setc(hair_row, "#f0c020")
    pg.evaluate("(() => { const t = S.P.textures[0]; const w = words(t); w[0] = 0x07C1; setWords(t, w); changed(); })()")  # a painted pixel on the emblem
    look = lookNow()
    check("the new character is in the bar, named, with the preview titled", pg.locator("#chars .char[aria-pressed=true]", has_text="Test Luigi").count() == 1 and pg.text_content("#previewName") == "Test Luigi")
    pg.locator("#chars .char", has_text="My Mario").click()
    check("switching shows the other character's look", lookNow() == [{}, {}, {}] and pg.evaluate("S.name") == "My Mario")
    pg.locator("#chars .char", has_text="Test Luigi").click()
    check("switching back brings back colours, eye colour and pictures", lookNow() == look)
    with pg.expect_download() as d: pg.click("#btnCharDown")
    pal_path = f"{T}/test-luigi.json"; d.value.save_as(pal_path); pal = json.load(open(pal_path))
    check("downloaded character: name, colours, pictures", pal["format"] == "rom-studio-n64-character/1" and pal["name"] == "Test Luigi" and pal["colors"]["cap"]["main"] == "00A000" and pal["tints"] == {"eyes": "A02060"} and set(pal["pictures"]) == {"emblem", "eyes", "eyes_half", "moustache", "sideburns"}, sorted(pal.get("pictures", {})))
    pg.click("#btnCharCopy"); pg.wait_for_timeout(100)
    check("Copy makes a second, identical character", pg.evaluate("S.name") == "Test Luigi copy" and lookNow() == look)
    pg.click("#btnStart")
    check("Start over clears the copy, not the original", lookNow() == [{}, {}, {}] and json.loads(pg.evaluate("JSON.stringify(charStore().list.find(c => c.name === 'Test Luigi').colors)")) == look[0])
    pg.click("#btnCharDel"); pg.wait_for_timeout(100)
    check("Delete removes it", pg.evaluate("myChars().map(c => c.name)") == ["My Mario", "Test Luigi"], pg.evaluate("myChars().map(c => c.name)"))
    pg.locator("#chars .char", has_text="Test Luigi").click(); pg.click("#btnCharDel"); pg.wait_for_timeout(100)
    pg.set_input_files("#fChar", pal_path); pg.wait_for_timeout(300)
    check("opening the .json brings it back as a character", pg.evaluate("S.name") == "Test Luigi" and lookNow() == look)
    pg.reload(); pg.wait_for_timeout(1500)
    check("characters survive a reload, the picked one still picked", pg.evaluate("[myChars().map(c => c.name), S.name]") == [["My Mario", "Test Luigi"], "Test Luigi"] and lookNow() == look)
    old = {"format": "rom-studio-n64-palette/1", "game": "sm64", "name": "Old style", "colors": pal["colors"], "tints": pal["tints"]}; json.dump(old, open(f"{T}/old.json", "w"))
    pg.set_input_files("#fChar", f"{T}/old.json"); pg.wait_for_timeout(300)
    check("an older colours-only file opens; the tints redo the pictures", pg.evaluate("S.name") == "Old style" and pg.evaluate("Object.keys(S.textures).sort().join()") == "eyes,eyes_half,moustache,sideburns")
    json.dump({**pal, "game": "smw"}, open(f"{T}/wrong.json", "w")); pg.set_input_files("#fChar", f"{T}/wrong.json"); pg.wait_for_timeout(200)
    check("a character for another game is refused", "not Super Mario 64" in pg.text_content("#toast"), pg.text_content("#toast"))
    pg.click("#btnCharDel"); pg.locator("#chars .char", has_text="Test Luigi").click(); pg.click("#btnCharDel")
    pg.locator("#chars .char", has_text="My Mario").click(); pg.evaluate("S.undo = []; S.redo = []; updButtons()")
    # power-ups: the preview's wing and metal modes, and tinting their pictures
    modes = pg.evaluate("['normal', 'wing', 'metal'].map(m => { setMode(m); const r = S.model; return [m, r.tris.length, r.tris.filter(t => t.how === 'decal').length, r.tris.filter(t => t.how === 'env').length]; })")
    check("preview modes: wing cap adds the wings, metal cap wraps the shine", modes == [["normal", 752, 0, 0], ["wing", 760, 8, 0], ["metal", 752, 0, 752]], modes)
    pg.evaluate("setMode('normal')"); pg.click("#tabPictures")
    pg.locator("#texList button", has_text="Metal cap").click()
    check("picking the metal picture shows Metal cap", pg.evaluate("S.mode") == "metal")
    pg.evaluate("S.ink = wordOf(255, 200, 40); renderPictures()"); pg.click("#btnTexTint")
    gold = pg.evaluate("Array.from(N64Rom.hexWords(S.textures.metal))")
    check("tint makes the metal shine gold, lights and darks kept", all(((w >> 11) & 31) >= ((w >> 6) & 31) >= ((w >> 1) & 31) for w in gold) and len({w for w in gold}) > 8, len(set(gold)))
    pg.evaluate("cancelAnimationFrame(spin); spin = -1; S.view = { yaw: -0.5, pitch: 0.12 }; renderMario()")
    g = pg.evaluate("""(() => { const c = $('#mario'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, gold = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { n++; if (d[i] >= d[i + 1] && d[i + 1] >= d[i + 2]) gold++; } return [n, gold]; })()""")
    check("the metal preview turns gold", g[0] > 6000 and g[1] > g[0] * 0.8, g)
    pg.locator("#texList button", has_text="Wing cap: wing").first.click()
    check("picking a wing picture shows Wing cap", pg.evaluate("S.mode") == "wing")
    pg.evaluate("S.ink = wordOf(255, 60, 60); renderPictures()"); pg.click("#btnTexTint")
    pg.locator("#texList button", has_text="Cap emblem").click()
    check("other pictures go back to Normal", pg.evaluate("S.mode") == "normal")
    power = pg.evaluate("({ metal: S.textures.metal, wing: S.textures.wing })")
    pg.click("#btnStart"); pg.evaluate("S.undo = []; S.redo = []; S.tex = 0; updButtons()"); pg.click("button[data-tab=colours]")
    # 2. preset, then a colour picked by hand with its own shadow
    pg.get_by_role("button", name="Green (Luigi)").click()
    pg.check("#ownShades")
    pg.locator(".slot").nth(3).locator("input[type=color]").nth(1).evaluate("(e) => { e.value = '#102030'; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }")
    state = pg.evaluate("S.colors")
    check("preset + hand-picked shadow in the state", state.get("cap", {}).get("main") == "00A000" and state.get("shoes", {}).get("shade") == "102030", state)
    pg.click("#btnUndo"); check("Undo takes the hand pick back", "shoes" not in pg.evaluate("S.colors")); pg.click("#btnRedo")
    # paint: real pointer strokes on the cap emblem (white over the M), a fill, and a see-through pixel on the eyes
    pg.click("#tabPictures"); pg.wait_for_timeout(200)
    box = pg.locator("#paint").bounding_box(); cell = box["width"] / 32
    at = lambda x, y: (box["x"] + (x + .5) * cell, box["y"] + (y + .5) * cell)
    def stroke(pts):
        pg.mouse.move(*at(*pts[0])); pg.mouse.down()
        for q in pts[1:]: pg.mouse.move(*at(*q), steps=12)
        pg.mouse.up()
    pg.evaluate("S.ink = 0xFFFF; S.tool = 'pen'; S.size = 3; renderPictures()")
    for y in range(7, 22, 2): stroke([(7, y), (25, y)])
    pg.evaluate("S.ink = (20 << 6) | 1; renderPictures()"); stroke([(11, 8), (11, 20)]); stroke([(11, 19), (21, 19)])
    emblem = pg.evaluate("Array.from(N64Rom.hexWords(S.textures.emblem))")
    check("pencil strokes paint the emblem (an L, no red left)", emblem[16 * 32 + 12] == (20 << 6) | 1 and not any(w >> 11 > 20 and (w >> 6) & 31 < 8 for w in emblem), emblem[16 * 32 + 12])
    pg.click("#btnUndo"); u = pg.evaluate("Array.from(N64Rom.hexWords(S.textures.emblem))"); pg.click("#btnRedo")
    check("Undo takes back one stroke", u != emblem and pg.evaluate("Array.from(N64Rom.hexWords(S.textures.emblem))") == emblem)
    pg.locator("#texList button").nth(1).click(); pg.evaluate("S.tool = 'erase'; S.size = 1; renderPictures()"); stroke([(2, 2), (2, 2)])
    pg.evaluate("S.tool = 'fill'; S.ink = 0x07C1; renderPictures()"); stroke([(0, 31), (0, 31)])
    check("see-through and fill on the eyes", "eyes" in pg.evaluate("S.textures"))
    pg.evaluate("cancelAnimationFrame(spin); spin = -1; S.view = { yaw: 0, pitch: 0.1 }; renderMario()")
    reds = pg.evaluate("""(() => { const c = $('#mario'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height * .35).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] > 180 && d[i + 1] < 60 && d[i + 2] < 60) n++; return n; })()""")
    check("the preview shows the painted emblem (no red M on the green cap)", reds < 20, reds)
    pg.evaluate(f"S.textures.metal = {json.dumps(power['metal'])}; S.textures.wing = {json.dumps(power['wing'])}; changed()")
    # abilities: the tab, saved in the character, in the built ROM
    pg.click("button[data-tab=abilities]")
    pg.locator(".ability", has_text="Size").get_by_role("button", name="Big", exact=True).click(); pg.locator(".ability", has_text="Shape").get_by_role("button", name="Tall", exact=True).click()
    check("Size and Shape scale the preview", [round(v, 4) for v in pg.evaluate("previewScale()")] == [1.125, 1.4375, 1.125] and pg.evaluate("S.abilities.size") == "big", pg.evaluate("previewScale()"))
    pg.click("#btnUndo"); pg.click("#btnUndo"); pg.evaluate("S.redo = []; updButtons()"); pg.click("button[data-tab=colours]")
    before_ab = pg.evaluate("S.abilities")
    check("the Luigi preset brings Higher jumps, Floaty falling and Tall", before_ab == {"jump": "higher", "gravity": "floaty", "shape": "tall"}, before_ab)
    pg.click("button[data-tab=abilities]"); pg.get_by_role("button", name="Super high").click(); pg.get_by_role("button", name="Super fast").click()
    pg.locator("[aria-label=more]").click(); pg.locator(".ability", has_text="Bosses go down").locator("input").check()
    pg.get_by_role("group", name="Start with").get_by_role("button", name="Wing cap").click(); pg.locator(".ability", has_text="No knockback").locator("input").check()
    pg.locator(".ability", has_text="Never run out").locator("input").check()
    want = {**before_ab, "jump": "super", "speed": "super", "lives": 5, "onehit": True, "powerup": "wing", "noknockback": True, "endless": True}
    check("Abilities tab sets them (on top of the Luigi preset's)", pg.evaluate("S.abilities") == want, pg.evaluate("S.abilities"))
    pg.click("#btnUndo"); check("Undo takes one back", pg.evaluate("S.abilities") == {k: v for k, v in want.items() if k != "endless"}); pg.click("#btnRedo")
    ab = pg.evaluate("S.abilities"); me = pg.evaluate("S.name")
    pg.get_by_role("button", name="+ New").click(); new_ab = pg.evaluate("S.abilities")
    pg.locator("#chars .char", has_text=me).first.click()
    check("abilities belong to the character", new_ab == {} and pg.evaluate("S.abilities") == ab, (new_ab, pg.evaluate("S.abilities")))
    pg.locator("#chars .char", has_text="New character").click(); pg.click("#btnCharDel"); pg.wait_for_timeout(100); pg.locator("#chars .char", has_text=me).first.click()
    pg.evaluate(f"S.abilities = {json.dumps(ab)}; changed()")
    # hat: a ready-made hat in place of the cap, in the preview, the character and the build
    pg.click("button[data-tab=hat]")
    top = lambda: pg.evaluate("(() => { setMode(S.mode); renderMario(); return Math.max(...S.model.verts.map(v => v.p[1])); })()")
    t0, n0 = top(), pg.evaluate("S.model.tris.length")
    names = pg.locator("#hatRows button").all_text_contents()
    check("the Hat tab lists his own cap and the ready-made hats", names[0] == "His own cap" and len(names) == 1 + pg.evaluate("S.P.hats.length") >= 2, names)
    pg.get_by_role("button", name="Top hat").click()
    check("a top hat in the preview (taller, more triangles)", pg.evaluate("S.hat") == "tophat" and top() > t0 + 20 and pg.evaluate("S.model.tris.length") > n0 + 100, (t0, top()))
    pg.click("#btnUndo"); check("Undo takes the hat off", pg.evaluate("S.hat") == ""); pg.click("#btnRedo")
    t1 = top(); size = lambda v: pg.locator("input[aria-label='Hat size']").evaluate(f"(e) => {{ e.value = {v}; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }}")
    size(0.8); t_small = top(); size(1.3)
    check("the Size slider shrinks and grows the hat in the preview", t_small < t1 - 15 and top() > t1 + 15 and pg.evaluate("S.hatSize") == 1.3, (t_small, t1, top()))
    pg.click("#btnUndo"); check("Undo takes the size back one step", pg.evaluate("S.hatSize") == 0.8); pg.click("#btnRedo")
    pg.click("#btnCharCopy"); check("the hat and its size are saved in the character", pg.evaluate("[charStore().list.find(c => c.id === S.charId).hat, charStore().list.find(c => c.id === S.charId).hatSize]") == ["tophat", 1.3])
    pg.click("#btnCharDel"); pg.wait_for_timeout(100); pg.locator("#chars .char", has_text=me).first.click()
    pg.click("button[data-tab=hat]"); pg.get_by_role("button", name="Top hat").click(); size(1.2)
    fits = pg.evaluate("S.P.hats.flatMap(h => [0.8, 1, 1.3].map(k => { try { return N64Rom.applyHat(S.P, S.segs.mario.slice(), h.id, k).length === S.segs.mario.length; } catch (e) { return e.message; } }))")
    check("every hat fits in the spare room (Mario's data keeps its size)", all(f is True for f in fits), fits)
    pg.click("button[data-tab=colours]")
    z, x, cfg, js, rb, r = download(pg, "edit")
    seg = js[0x800000:0x800000 + 0x35378]
    check("the hat (size 1.2) in the built ROM: same-size segment, cap lists call the hat, emblem moved onto it, wings moved, Ruby == page",
          js == rb and js[0x2ABCA8:0x2ABCAC] == (0x800000 + 0x35378).to_bytes(4, "big") and seg[0x116F8] == 0x06 and seg[0x18370] == 0x06
          and seg[0x112B0] == 0x03 and seg[0x18270] == 0x03 and seg[0x10410:0x10480] != bytes(pg.evaluate("Array.from(S.segs.mario.subarray(0x10410, 0x10480))")) and js[0x127D58:0x127D5E] != z64[0x127D58:0x127D5E])
    check("Start with the wing cap, no knockback: in the built ROM", js[0xFB9A:0xFB9C] == bytes([0, 0x19]) and js[0x8A28:0x8A2C] == bytes(4) and js[0x8A5C:0x8A70].hex() == "8fac0028240d001ea58d00261000000b00001025")
    check("bosses' health in the built ROM: 1 (Eyerok's and Wiggler's hitboxes 2)", [js[a] for a in (0x21A03F, 0x21C9C3, 0x622DB, 0x7F99B, 0x81E33, 0xEB5F6, 0xEDCAA, 0xED926)] == [1, 1, 1, 1, 1, 1, 2, 2]
          and [z64[a] for a in (0x21A03F, 0x21C9C3, 0x622DB, 0x7F99B, 0x81E33, 0xEB5F6, 0xEDCAA, 0xED926)] == [3, 3, 3, 3, 3, 3, 4, 4])
    check("abilities in the built ROM (Ruby == page)", js == rb and js[0xD736:0xD738] != z64[0xD736:0xD738] and js[0x1001A:0x1001C] == bytes([0, 5]) and js[0x14CA6:0x14CA8] == bytes([0, 0]), (js == rb, js[0xD736:0xD738].hex(), js[0x1001A:0x1001C].hex(), js[0x14CA6:0x14CA8].hex()))
    check("power-up pictures in the built ROM", js[0x800000 + 0x90:0x800000 + 0x1090].hex().upper() == power["metal"] and js[0x800000 + 0x8090:0x800000 + 0x9090].hex().upper() == power["wing"])
    check("Ruby build == browser build", r.returncode == 0 and js == rb, r.stderr[-300:])
    check("built ROM grew to 16 MB with a valid boot checksum", len(js) == 0x1000000 and js[0x10:0x18] == crc6102(js), js[0x10:0x18].hex())
    ips = [n for n in zipfile.ZipFile(z).namelist() if n.endswith(".ips")][0]
    check("the IPS rebuilds the same ROM", apply_ips(z64, zipfile.ZipFile(z).read(ips)) == js, f"{len(zipfile.ZipFile(z).read(ips))} byte patch")
    seg = js[0x800000:0x800000 + 0x90]
    check("painted pictures in the built ROM", js[0x800000 + 0x1890:0x800000 + 0x1890 + 0x800].hex().upper() == cfg["state"]["textures"]["emblem"] and js[0x800000 + 0x3090:0x800000 + 0x3890].hex().upper() == cfg["state"]["textures"]["eyes"])
    check("segment 4 copied raw with the new colours", seg[0x18:0x1B] == bytes.fromhex("005000") and seg[0x20:0x23] == bytes.fromhex("00A000") and seg[0x48 + 8:0x48 + 11] == bytes.fromhex("721C0E") and seg[0x48:0x4B] == bytes.fromhex("102030"))
    check("load command now LOAD_RAW", js[0x2ABCA0:0x2ABCAC].hex() == "170c00040080000000835378", js[0x2ABCA0:0x2ABCAC].hex())
    # the Ruby tool's own colour dump of the original
    rc = subprocess.run(["ruby", f"{REPO}/tools/n64_build.rb", "colors", f"{T}/clean.n64", f"{x}/profile.json"], capture_output=True, text=True)
    check("Ruby `colors` reads the same slots (from a .n64 dump)", rc.returncode == 0 and json.loads(rc.stdout)["colors"] == slots, rc.stderr[-200:])

    # 3. reopen the project, download again
    pg.reload(); pg.wait_for_timeout(1500)
    check("reload reopens the kept ROM and colours", pg.evaluate("S.rom && S.rom.length") == 0x800000 and pg.evaluate("S.colors") == state)
    pg.click("#btnStart"); pg.set_input_files("#fProj", z); pg.wait_for_timeout(2000)
    check("project reopens as a character with its colours", pg.evaluate("S.colors") == state and pg.evaluate("S.name").startswith(cfg["name"]), pg.evaluate("S.name"))
    _, _, _, js2, _, _ = download(pg, "again")
    check("re-download gives the same ROM", js2 == js)
    pg.click("#btnStart"); pg.wait_for_timeout(200)
    _, _, _, js3, rb3, r3 = download(pg, "untouched")
    check("untouched build is the original ROM (JS and Ruby)", js3 == z64 and rb3 == z64, r3.stderr[-200:])
    b.close()
check("no page errors", not errors, errors[:3])

# 5. abilities in the running game
sys.path.insert(0, f"{DEV}/n64harness")
import run as n64
if n64.available():
    from concurrent.futures import ThreadPoolExecutor
    NAV = ["100 103 10 0 0", "160 163 10 0 0", "220 223 10 0 0", "300 309 0 -80 0", "310 313 0 0 80", "330 332 80 0 0"] + [f"{f} {f+2} 80 0 0" for f in range(340, 1911, 30)]
    ACT, Y, SPD, LIVES, HP = "u32:0x8033B17C", "f32:0x8033B1B0", "f32:0x8033B1C4", "s8:0x8033B21D", "s16:0x8033B21E"
    OBJ = 0x8034B888  # Mario's object (MarioState.marioObj, checked below): scale at +0x2C, hitbox radius/height at +0x1F8
    BODY = ["u32:0x8033B1F8"] + [f"f32:{hex(OBJ + o)}" for o in (0x2C, 0x30, 0x34, 0x1F8, 0x1FC)]
    def measure(rom):
        rows = {r[0]: r for r in n64.run(rom, NAV + ["2000 2040 80 0 0", "2100 2160 0 0 80", "poke 2170 u16 0x8033B222 0x0800", "poke 2200 u16 0x8033B21E 0x00FF"], 2600, [ACT, Y, SPD, LIVES] + BODY + [HP, "u32:0x8033B174"])}
        if 1999 not in rows or int(rows[1999][1]) != 0x0C400201: return {"error": f"not standing still at 1999: {hex(int(rows[1999][1])) if 1999 in rows else 'no frames'}"}
        g = rows[1999][2]
        return {"jump": round(max(rows[f][2] for f in range(2000, 2090)) - g, 1), "air": sum(1 for f in range(2000, 2095) if rows[f][2] > g + .5),
                "speed": round(max(rows[f][3] for f in range(2100, 2165)), 2), "lives": (int(rows[1999][4]), int(rows[2599][4])),
                "obj": int(rows[1999][5]), "scale": [round(v, 3) for v in rows[1999][6:9]], "hitbox": rows[1999][9:11],
                "hurt": int(rows[2168][11]) - int(rows[2195][11]), "flags": int(rows[1999][12])}  # health lost to 8 hurt ticks; Mario's flags
    def ability_rom(ab):  # built by the page's own code, so the bytes are the ones a download gets
        js = f"""global.window = global; window.N64_PROFILES = []; for (const f of ["lib/rom.js", "profiles/sm64.js"]) require("{REPO}/n64/" + f);
          const fs = require("fs"); process.stdout.write(Buffer.from(N64Rom.build(N64_PROFILES[0], new Uint8Array(fs.readFileSync("{T}/clean.z64")), {{ abilities: {json.dumps(ab)} }})));"""
        return subprocess.run(["node", "-e", js], capture_output=True, check=True).stdout
    def hat_rom(st):
        js = f"""global.window = global; window.N64_PROFILES = []; for (const f of ["lib/rom.js", "profiles/sm64.js", "profiles/sm64_hats.js"]) require("{REPO}/n64/" + f);
          const fs = require("fs"); process.stdout.write(Buffer.from(N64Rom.build(N64_PROFILES[0], new Uint8Array(fs.readFileSync("{T}/clean.z64")), {json.dumps(st)})));"""
        return subprocess.run(["node", "-e", js], capture_output=True, check=True).stdout
    cases = {"clean": {}, "luigi": {"jump": "higher", "gravity": "floaty"}, "fast": {"speed": "fast", "lives": 10, "endless": True, "invincible": True, "powerup": "vanish", "noknockback": True},
             "tiny_tall": {"size": "tiny", "shape": "verytall"}, "hat": "tophat"}  # at the biggest size
    with ThreadPoolExecutor(2) as ex: got = dict(zip(cases, ex.map(lambda ab: measure(hat_rom({"hat": ab, "hatSize": 1.3}) if isinstance(ab, str) else ability_rom(ab) if ab else z64), cases.values())))
    c, l, f, t = got["clean"], got["luigi"], got["fast"], got["tiny_tall"]
    print("   measured:", got)
    check("clean: jump, run, a life lost", c.get("jump", 0) > 200 and 31 < c.get("speed", 0) < 33 and c.get("lives") == (4, 3), c)
    check("Higher + Floaty: higher and longer in the air", "error" not in l and l["jump"] > c["jump"] * 1.4 and l["air"] > c["air"] + 5, l)
    check("Fast: faster running", "error" not in f and f["speed"] > c["speed"] + 3, f)
    check("he starts with his cap; Start with Vanish cap: vanish too, for good", c.get("flags", 0) & 0x1F == 0x11 and f.get("flags", 0) & 0x1F == 0x13, (c.get("flags"), f.get("flags")))
    check("getting hurt costs health; Invincible: none", c.get("hurt") == 0x200 and f.get("hurt") == 0, (c.get("hurt"), f.get("hurt")))
    check("Lives at the start = 10, and Never run out keeps them", f.get("lives") == (10, 10), f.get("lives"))
    check("clean: Mario's object, scale 1, hitbox 37 x 160", c.get("obj") == OBJ and c.get("scale") == [1, 1, 1] and c.get("hitbox") == [37, 160], (c.get("obj"), c.get("scale"), c.get("hitbox")))
    check("Tiny + Very tall: hitbox halved, stretched every frame, still standing and jumping", "error" not in t and t["obj"] == OBJ and t["hitbox"] == [19, 80] and t["scale"] == [0.75, 1.352, 0.75] and abs(t["jump"] - c["jump"]) < 1 and t["lives"] == (4, 3), t)
    check("with the hat at its biggest the game runs: castle grounds, standing, jumping as usual", "error" not in got["hat"] and abs(got["hat"]["jump"] - c["jump"]) < 1, got["hat"])
else: print("SKIP abilities in the game (needs cc, libmupen64plus-dev, mupen64plus-video-rice, xvfb-run)")

# 4. boot both builds and compare the attract demo
mupen = shutil.which("mupen64plus") or (os.path.exists("/usr/games/mupen64plus") and "/usr/games/mupen64plus")
if mupen and shutil.which("xvfb-run"):
    from PIL import Image, ImageChops
    def shot(rom, tag):
        d = f"{T}/shots_{tag}"; os.makedirs(d, exist_ok=True); os.makedirs(f"{T}/m64home", exist_ok=True); env = {**os.environ, "HOME": f"{T}/m64home"}
        subprocess.run(["timeout", "240", "xvfb-run", "-a", "-s", "-screen 0 640x480x24", mupen, "--noosd", "--nospeedlimit", "--windowed", "--resolution", "640x480",
                        "--gfx", "mupen64plus-video-rice", "--audio", "dummy", "--input", "dummy", "--testshots", "1200", "--sshotdir", d, rom], env=env, capture_output=True)
        fs = sorted(os.listdir(d)); return Image.open(f"{d}/{fs[-1]}").convert("RGB") if fs else None
    # the demo replays recorded input, so abilities would send Mario somewhere else: colours and pictures only here
    looks = {k: v for k, v in cfg["state"].items() if k not in ("abilities", "hat", "hatSize")}
    js_build = f"""global.window = global; window.N64_PROFILES = []; for (const f of ["lib/rom.js", "profiles/sm64.js"]) require("{REPO}/n64/" + f);
      const fs = require("fs"); fs.writeFileSync("{T}/looks.z64", N64Rom.build(N64_PROFILES[0], new Uint8Array(fs.readFileSync("{T}/clean.z64")), {json.dumps(looks)}));"""
    subprocess.run(["node", "-e", js_build], check=True)
    a, e = shot(f"{T}/clean.z64", "orig"), shot(f"{T}/looks.z64", "edit")
    ok = a is not None and e is not None
    if ok:
        mask = ImageChops.difference(a, e).convert("L").point(lambda v: 255 if v > 40 else 0)
        n = sum(1 for v in mask.getdata() if v)
        mean = lambda im: [sum(c) / max(n, 1) for c in zip(*[px for px, m in zip(im.getdata(), mask.getdata()) if m])] if n else [0, 0, 0]
        ma, me = mean(a), mean(e)
        check("both builds boot to the demo; changed pixels go from red/blue to green", n > 50 and me[1] > me[0] and ma[0] + ma[2] > 2 * ma[1], (n, [round(v) for v in ma], [round(v) for v in me]))
    else: check("both builds boot to the demo", False, "no screenshots")
else: print("SKIP boot check (no mupen64plus / xvfb-run)")
print(f"{sum(res)}/{len(res)} passed"); sys.exit(0 if all(res) else 1)
