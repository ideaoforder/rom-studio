// ROM Studio (N64): the editor page. Game knowledge lives in profiles/*.js; formats in lib/rom.js.
// What a project saves: S.colors ({slotId: {main, shade}}, only slots that differ from the ROM). Everything else is view state.
"use strict";
const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : String(k));
  return e;
};
const STORE = "rom-studio-n64-v1";
const S = { P: null, rom: null, segs: null, model: null, colors: {}, ownShades: false, undo: [], redo: [], name: "", view: { yaw: -0.5, pitch: 0.12 } };

// ------------------------------------------------------------------ model
const orig = c => N64Rom.slotColors(S.segs, c);
const cur = c => ({ ...orig(c), ...(S.colors[c.id] || {}) });
// keep only slots that differ from the ROM, so an untouched slot never makes the build move data
function setSlot(c, v) {
  const o = orig(c), n = { ...cur(c), ...v };
  if (n.main === o.main && n.shade === o.shade) delete S.colors[c.id]; else S.colors[c.id] = n;
}
const toCss = h => "#" + h.toLowerCase(), fromCss = c => c.slice(1).toUpperCase();

// ------------------------------------------------------------------ undo / persistence
const snap = () => JSON.stringify({ colors: S.colors });
function checkpoint() { S.undo.push(snap()); if (S.undo.length > 100) S.undo.shift(); S.redo = []; updButtons(); }
function restoreSnap(s) { S.colors = JSON.parse(s).colors; }
function undo() { if (!S.undo.length) return; S.redo.push(snap()); restoreSnap(S.undo.pop()); changed(); }
function redo() { if (!S.redo.length) return; S.undo.push(snap()); restoreSnap(S.redo.pop()); changed(); }
function persist() {
  if (!S.P) return;
  try { localStorage.setItem(STORE, JSON.stringify({ game: S.P.id, name: S.name, colors: S.colors })); } catch (e) { /* private mode: no autosave */ }
}
// N64 ROMs are too big for localStorage, so the ROM itself is kept in IndexedDB (this site's own, never uploaded).
function romDb(mode, fn) {
  return new Promise((ok, fail) => {
    if (!window.indexedDB) return fail(new Error("no IndexedDB"));
    const req = indexedDB.open(STORE, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("rom");
    req.onerror = () => fail(req.error);
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction("rom", mode), r = fn(tx.objectStore("rom"));
      tx.oncomplete = () => { db.close(); ok(r && r.result); }; tx.onerror = () => { db.close(); fail(tx.error); };
    };
  });
}
const keepRom = rom => romDb("readwrite", st => st.put(rom, "rom")).catch(() => { /* no room: the ROM is asked for again */ });
const keptRom = () => romDb("readonly", st => st.get("rom")).catch(() => null);
function updButtons() { $("#btnUndo").disabled = !S.undo.length; $("#btnRedo").disabled = !S.redo.length; $("#btnSave").disabled = !S.rom; $("#btnStart").disabled = !S.rom; }
function changed() { persist(); updButtons(); render(); }
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

// ------------------------------------------------------------------ opening
function useRom(rom, state) {
  const P = window.N64_PROFILES.find(p => N64Rom.matches(p, rom));
  if (!P) return false;
  S.P = P; S.rom = rom; S.segs = N64Rom.decodeSegments(P, rom); S.model = null;
  try { if (P.preview) S.model = N64Model.read(P, rom, S.segs); } catch (e) { console.error(e); } // no preview, still editable
  S.colors = state?.colors || {}; S.name = state?.name || ""; S.undo = []; S.redo = [];
  $("#romChip").textContent = P.game; $("#romChip").className = "chip ok";
  $("#welcome").hidden = true; persist(); keepRom(rom); updButtons(); render(); return true;
}
// Opening is deliberately loud: on an iPad there's no console, so anything that goes wrong is said on the page.
function romMsg(text) { const m = $("#romMsg"); m.textContent = text || ""; m.hidden = !text; if (text) { $("#welcome").hidden = false; m.scrollIntoView({ block: "nearest" }); } }
async function openRom(file) {
  romMsg("");
  let bytes = new Uint8Array(await file.arrayBuffer()), name = file.name;
  try {
    if (bytes[0] === 0x50 && bytes[1] === 0x4B) { // a .zip: a project, or the ROM inside it
      const z = await unzip(bytes.buffer);
      if (z["config.json"]) return openProject(file);
      name = Object.keys(z).find(n => /\.(z64|v64|n64)$/i.test(n)) || Object.keys(z).sort((a, b) => z[b].length - z[a].length)[0];
      if (!name) throw new Error("That .zip is empty.");
      bytes = z[name];
    }
  } catch (e) { romMsg(`Couldn't read "${file.name}": ${e.message || e}`); return; }
  const got = N64Rom.normalize(bytes);
  if (!got) { romMsg(`"${name}" doesn't look like an N64 ROM (.z64, .v64 or .n64).`); return; }
  if (!window.N64_PROFILES.some(p => N64Rom.matches(p, got.rom))) {
    const want = window.N64_PROFILES.map(p => `${p.game}: ${p.rom.size.toLocaleString()} bytes`).join("; ");
    romMsg(`"${name}" is an N64 ROM, but not one ROM Studio knows yet. It's ${bytes.length.toLocaleString()} bytes, CRC32 ${crc32(got.rom).toString(16).toUpperCase().padStart(8, "0")} (as .z64). Supported: ${want}, CRC32 3CE60709.`);
    return;
  }
  let keep = null;
  try { const saved = JSON.parse(localStorage.getItem(STORE) || "null"), P = window.N64_PROFILES.find(p => N64Rom.matches(p, got.rom)); if (saved && saved.game === P.id) keep = saved; } catch (e) { /* ignore */ }
  try {
    useRom(got.rom, keep);
    if (got.order !== "z64") toast(`Opened a .${got.order} dump (byte order fixed). Downloads are .z64.`);
    else if (keep && Object.keys(keep.colors || {}).length) toast("Picked up your saved colours for this game.");
  } catch (e) { console.error(e); romMsg(`Opened the ROM, but something broke while setting up: ${e.message || e}`); }
}
async function openProject(file) {
  const buf = await file.arrayBuffer();
  try {
    if (/\.json$/i.test(file.name)) {
      const o = JSON.parse(new TextDecoder().decode(buf));
      if (!S.rom) { toast("Open the ROM first, then the backup."); return; }
      checkpoint(); S.colors = o.state?.colors || o.colors || {}; changed(); return;
    }
    const z = await unzip(buf), cfg = JSON.parse(new TextDecoder().decode(z["config.json"]));
    const got = z[cfg.original] ? N64Rom.normalize(z[cfg.original]) : S.rom && { rom: S.rom };
    if (!got) { toast("This project has no ROM inside. Open the ROM first, then the project."); return; }
    if (useRom(got.rom, { ...cfg.state, name: cfg.name })) toast(`Opened ${cfg.name || "project"}`);
    else toast("That project is for a ROM ROM Studio doesn't know.");
  } catch (e) { console.error(e); toast("Couldn't read that project: " + e.message); }
}
function startOver() {
  if (!S.P) return;
  checkpoint(); S.colors = {}; S.name = ""; changed();
  toast("Started over. Undo brings your colours back.");
}

// ------------------------------------------------------------------ download
const fileSafe = s => s.trim().replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-").toLowerCase().slice(0, 60);
function download() {
  $("#dlName").value = S.name || `${S.P.id}-hack`;
  const prev = () => { const b = fileSafe($("#dlName").value) || "rom-hack"; $("#dlFiles").textContent = `${b}.zip · inside: ${b}.z64 (play this), ${b}.ips, your project files and the original ROM`; };
  $("#dlName").oninput = prev; prev(); $("#dlDlg").showModal();
}
function doDownload() {
  const base = fileSafe($("#dlName").value) || "rom-hack"; S.name = $("#dlName").value.trim(); persist();
  let out;
  try { out = N64Rom.build(S.P, S.rom, { colors: S.colors }, S.segs); } catch (e) { toast(e.message); return; }
  const enc = new TextEncoder(), state = { colors: S.colors };
  const cfg = { format: "rom-studio-n64/1", game: S.P.id, name: S.name, original: "original.z64", profile: "profile.json", output: `${base}.z64`, state };
  const blob = zip([
    { name: "config.json", data: enc.encode(JSON.stringify(cfg, null, 1)) },
    { name: "profile.json", data: enc.encode(JSON.stringify(S.P)) },
    { name: "original.z64", data: S.rom },
    { name: `${base}.z64`, data: out },
    { name: `${base}.ips`, data: ips(S.rom, out) },
  ]);
  const a = el("a", { href: URL.createObjectURL(blob), download: `${base}.zip` }); document.body.append(a); a.click(); a.remove();
  toast(`Saved ${base}.zip`);
}

// ------------------------------------------------------------------ rendering
function render() {
  $("#viewArt").hidden = !S.P; if (!S.P) return;
  $("#ownShades").checked = S.ownShades;
  renderPresets(); renderSlots(); renderMario();
}
function renderPresets() {
  const box = $("#presets"); box.replaceChildren(el("span", { class: "label" }, "Try"));
  for (const [name, mains] of Object.entries(S.P.presets || {})) {
    const dots = el("span", { class: "dots" }, ...S.P.colors.slice(0, 2).map(c => el("i", { style: `background:${toCss(mains[c.id] || orig(c).main)}` })));
    box.append(el("button", { type: "button", class: "btn", onclick: () => applyPreset(name, mains) }, dots, name));
  }
}
function applyPreset(name, mains) {
  checkpoint(); S.colors = {};
  for (const c of S.P.colors) if (mains[c.id]) setSlot(c, { main: mains[c.id], shade: N64Rom.halfOf(mains[c.id]) });
  changed(); toast(`${name} colours`);
}
function renderSlots() {
  const box = $("#slots"); box.replaceChildren();
  for (const c of S.P.colors) {
    const v = cur(c), o = orig(c), edited = !!S.colors[c.id];
    const main = el("input", { type: "color", value: toCss(v.main), "aria-label": `${c.label}: colour` });
    const shade = el("input", { type: "color", value: toCss(v.shade), "aria-label": `${c.label}: shadow colour`, disabled: !S.ownShades });
    main.addEventListener("input", e => preview(c, { main: fromCss(e.target.value), ...(S.ownShades ? {} : { shade: N64Rom.halfOf(fromCss(e.target.value)) }) }));
    main.addEventListener("change", e => commit(c, { main: fromCss(e.target.value), ...(S.ownShades ? {} : { shade: N64Rom.halfOf(fromCss(e.target.value)) }) }));
    shade.addEventListener("input", e => preview(c, { shade: fromCss(e.target.value) }));
    shade.addEventListener("change", e => commit(c, { shade: fromCss(e.target.value) }));
    box.append(el("div", { class: "slot" + (edited ? " edited" : "") },
      el("span", { class: "name" }, c.label),
      el("label", { class: "pick" }, main, el("small", {}, "colour")),
      el("label", { class: "pick" }, shade, el("small", {}, "shadow")),
      el("output", {}, `#${v.main}`),
      el("button", { type: "button", class: "btn", disabled: !edited, title: `Back to #${o.main}`, onclick: () => { checkpoint(); delete S.colors[c.id]; changed(); } }, "Reset")));
  }
}
// Mario as the game draws him, from the ROM's own model, with the current colours. Drag to turn him.
function renderMario() {
  const c = $("#mario"); $("#previewPanel").hidden = !S.model; if (!S.model) return;
  const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round((r.width || 300) * dpr), h = Math.round((r.height || 380) * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const byId = Object.fromEntries(S.P.colors.map(x => [x.id, x]));
  N64Render.draw(c, S.model, (id, role) => cur(byId[id])[role].match(/../g).map(x => parseInt(x, 16)), S.view);
}
let spin = 0; // turns slowly until someone touches him
function spinMario(t) {
  if (spin === -1) return;
  if (S.model && !document.hidden && !$("#viewArt").hidden) { S.view.yaw = -0.5 + Math.sin(t / 2400) * 0.9; renderMario(); }
  spin = requestAnimationFrame(spinMario);
}
function marioEvents() {
  const c = $("#mario"); let drag = null;
  c.addEventListener("pointerdown", e => { cancelAnimationFrame(spin); spin = -1; drag = { x: e.clientX, y: e.clientY, yaw: S.view.yaw, pitch: S.view.pitch }; c.setPointerCapture(e.pointerId); });
  c.addEventListener("pointermove", e => {
    if (!drag) return;
    S.view.yaw = drag.yaw + (e.clientX - drag.x) * 0.012;
    S.view.pitch = Math.max(-0.6, Math.min(0.9, drag.pitch + (e.clientY - drag.y) * 0.008));
    renderMario();
  });
  const end = () => { drag = null; }; c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
  addEventListener("resize", () => renderMario());
  spin = requestAnimationFrame(spinMario);
}
// While a picker is open, show the colour without saving or adding undo steps; "change" commits one undo step.
let before = null;
function preview(c, v) { if (before == null) before = snap(); setSlot(c, v); renderMario(); }
function commit(c, v) {
  const was = before ?? snap(); before = null;
  setSlot(c, v); if (snap() === was) return render();
  S.undo.push(was); if (S.undo.length > 100) S.undo.shift(); S.redo = []; changed();
}

// ------------------------------------------------------------------ wiring
function init() {
  $("#gamesList").replaceChildren("Supported: ", ...window.N64_PROFILES.flatMap((p, i) => [i ? ", " : "", el("strong", {}, p.game), ` (${p.rom.size.toLocaleString()} bytes; .z64, .v64 or .n64)`]));
  $("#btnRom").onclick = () => $("#fRom").click(); $("#btnProj").onclick = () => $("#fProj").click();
  // read the file before clearing the input (iOS can drop the File once the input is reset)
  $("#fRom").onchange = async e => { const f = e.target.files[0]; if (f) await openRom(f); e.target.value = ""; };
  $("#fProj").onchange = async e => { const f = e.target.files[0]; if (f) await openProject(f); e.target.value = ""; };
  $("#btnUndo").onclick = undo; $("#btnRedo").onclick = redo; $("#btnSave").onclick = download; $("#btnStart").onclick = startOver;
  $("#ownShades").onchange = e => { S.ownShades = e.target.checked; render(); };
  $("#dlDlg").addEventListener("close", () => { if ($("#dlDlg").returnValue === "ok") doDownload(); });
  document.addEventListener("keydown", e => {
    if (e.target.matches("input[type=text], textarea, select")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  });
  marioEvents(); render();
  // a ROM inserted on the landing page (../index.html) opens as if it had been picked here; otherwise reopen the last one
  (window.RomHandoff ? RomHandoff.take() : Promise.resolve(null)).then(async f => {
    if (f) return openRom(f);
    const rom = await keptRom(); if (!rom || S.P) return;
    let saved = null; try { saved = JSON.parse(localStorage.getItem(STORE) || "null"); } catch (e) { /* nothing saved */ }
    useRom(rom, saved);
  });
}
init();
