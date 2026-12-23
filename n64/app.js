// ROM Studio (N64): the editor page. Game knowledge lives in profiles/*.js; formats in lib/rom.js.
// What a project saves: S.colors ({slotId: {main, shade}}) and S.textures ({textureId: RGBA16 hex}), only what differs
// from the ROM. Everything else is view state.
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
const S = { P: null, rom: null, segs: null, model: null, colors: {}, textures: {}, tints: {}, abilities: {}, hat: "", hatSize: 1, ownShades: false, undo: [], redo: [], name: "", view: { yaw: -0.5, pitch: 0.12 },
  tab: "colours", tex: 0, mode: "normal", models: {}, tool: "pen", size: 1, mirror: false, ink: 0xF801 /* red, drawn */ };

// ------------------------------------------------------------------ model
const orig = c => N64Rom.slotColors(S.segs, c);
const cur = c => ({ ...orig(c), ...(S.colors[c.id] || {}) });
// keep only slots that differ from the ROM, so an untouched slot never makes the build move data
function setSlot(c, v) {
  const o = orig(c), n = { ...cur(c), ...v };
  if (n.main === o.main && n.shade === o.shade) delete S.colors[c.id]; else S.colors[c.id] = n;
}
const toCss = h => "#" + h.toLowerCase(), fromCss = c => c.slice(1).toUpperCase();

// pictures: RGBA16 words (RRRRRGGGGGBBBBBA); A = 0 is see-through
const texDefs = () => S.P.textures || [];
const origWords = new Map(); // texture id -> the ROM's words
function words(t) {
  if (!origWords.has(t.id)) origWords.set(t.id, N64Rom.texWords(S.segs, t));
  return S.textures[t.id] ? N64Rom.hexWords(S.textures[t.id]) : origWords.get(t.id).slice();
}
function setWords(t, w) { const h = N64Rom.wordsHex(w); if (h === N64Rom.wordsHex(origWords.get(t.id))) delete S.textures[t.id]; else S.textures[t.id] = h; }
const rgbOf = w => [(w >> 11) & 31, (w >> 6) & 31, (w >> 1) & 31].map(x => Math.round(x * 255 / 31));
const wordOf = (r, g, b) => (Math.round(r * 31 / 255) << 11) | (Math.round(g * 31 / 255) << 6) | (Math.round(b * 31 / 255) << 1) | 1;
const cssOf = w => "#" + rgbOf(w).map(x => x.toString(16).padStart(2, "0")).join("");

// tints: colours that live in pictures (see the profile's `tints`)
const tintDefs = () => S.P.tints || [];
const lum = w => { const [r, g, b] = rgbOf(w); return 0.299 * r + 0.587 * g + 0.114 * b; };
const picks = { opaque: w => !!(w & 1), blue: w => { const [r, g, b] = rgbOf(w); return !!(w & 1) && b > r + 60 && b > g + 40; } };
const refMemo = new Map();
function tintRef(td, t) { // the picture's commonest pixel of the kind this tint changes
  const k = td.id + ":" + t.id; if (refMemo.has(k)) return refMemo.get(k);
  const n = new Map(); for (const w of origWords.get(t.id) || words(t)) if (picks[td.pick](w)) n.set(w, (n.get(w) || 0) + 1);
  const best = [...n].sort((a, b) => b[1] - a[1])[0]; refMemo.set(k, best ? best[0] : null); return refMemo.get(k);
}
function tinted(td, t, target) { // target "RRGGBB" or null (= the game's own)
  words(t); const o = origWords.get(t.id).slice(), ref = tintRef(td, t); if (!target || ref == null) return o;
  const T = target.match(/../g).map(x => parseInt(x, 16)), lr = lum(ref);
  for (let i = 0; i < o.length; i++) if (picks[td.pick](o[i])) { const f = (lum(o[i]) + 8) / (lr + 8); o[i] = wordOf(...T.map(c => Math.min(255, c * f))); }
  return o;
}
const tintTarget = td => td.slot ? (() => { const c = S.P.colors.find(x => x.id === td.slot); return cur(c).main === orig(c).main ? null : cur(c).main; })() : S.tints[td.id] || null;
const refHex = td => rgbOf(tintRef(td, texDefs().find(t => t.id === td.textures[0]))).map(x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
const tintShown = td => tintTarget(td) || refHex(td);
// Moves pictures from one tint to the next, unless someone has painted them since (then they're theirs).
function retint(td, from, to) {
  for (const id of td.textures) {
    const t = texDefs().find(x => x.id === id), w = words(t), was = tinted(td, t, from);
    if (w.length === was.length && w.every((x, i) => x === was[i])) setWords(t, tinted(td, t, to));
  }
}
function withTints(fn) { // run a colour change; pictures that follow a colour slot follow it
  const before = tintDefs().filter(td => td.slot).map(td => [td, tintTarget(td)]);
  fn();
  for (const [td, from] of before) { const to = tintTarget(td); if (from !== to) retint(td, from, to); }
}

// ------------------------------------------------------------------ undo / persistence
const snap = () => JSON.stringify({ colors: S.colors, textures: S.textures, tints: S.tints, abilities: S.abilities, hat: S.hat, hatSize: S.hatSize });
function checkpoint() { S.undo.push(snap()); if (S.undo.length > 100) S.undo.shift(); S.redo = []; updButtons(); }
function restoreSnap(s) { const o = JSON.parse(s); S.colors = o.colors; S.textures = o.textures || {}; S.tints = o.tints || {}; S.abilities = o.abilities || {}; S.hat = o.hat || ""; S.hatSize = o.hatSize || 1; S.models = {}; }
function undo() { if (!S.undo.length) return; S.redo.push(snap()); restoreSnap(S.undo.pop()); changed(); }
function redo() { if (!S.redo.length) return; S.undo.push(snap()); restoreSnap(S.redo.pop()); changed(); }
function persist() {
  saveCurrent();
  if (!S.P) return;
  try { localStorage.setItem(STORE, JSON.stringify({ game: S.P.id, name: S.name, colors: S.colors, textures: S.textures, tints: S.tints, abilities: S.abilities, hat: S.hat, hatSize: S.hatSize })); } catch (e) { /* private mode: no autosave */ }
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
  S.P = P; S.rom = rom; S.segs = N64Rom.decodeSegments(P, rom); S.models = {}; S.mode = "normal"; S.model = null; S.romPv = null; S.frame = null;
  setMode("normal");
  refMemo.clear(); origWords.clear(); S.charId = null;
  if (state?.asNew) { setupChars(null); loadChar(addChar({ name: state.name || "From a project", colors: state.colors, pictures: state.textures, tints: state.tints, abilities: state.abilities, hat: state.hat, hatSize: state.hatSize }, false)); }
  else setupChars(state);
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
      if (isCharFile(o)) return openChars([file]);
      checkpoint(); S.colors = o.state?.colors || o.colors || {}; S.textures = o.state?.textures || o.textures || {}; S.tints = o.state?.tints || o.tints || {}; changed(); return;
    }
    const z = await unzip(buf), cfg = JSON.parse(new TextDecoder().decode(z["config.json"]));
    const got = z[cfg.original] ? N64Rom.normalize(z[cfg.original]) : S.rom && { rom: S.rom };
    if (!got) { toast("This project has no ROM inside. Open the ROM first, then the project."); return; }
    if (useRom(got.rom, { ...cfg.state, name: cfg.name, asNew: true })) toast(`Opened ${cfg.name || "project"} as a character`);
    else toast("That project is for a ROM ROM Studio doesn't know.");
  } catch (e) { console.error(e); toast("Couldn't read that project: " + e.message); }
}
function startOver() {
  if (!S.P) return;
  checkpoint(); S.colors = {}; S.textures = {}; S.tints = {}; S.abilities = {}; S.hat = ""; S.hatSize = 1; S.models = {}; changed();
  toast(`${S.name} is back to the game's look. Undo brings your work back.`);
}

// ------------------------------------------------------------------ download
const fileSafe = s => s.trim().replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-").toLowerCase().slice(0, 60);
function download() {
  $("#dlName").value = S.name || `${S.P.id}-hack`; // the character's name; changing it here renames the character
  const prev = () => { const b = fileSafe($("#dlName").value) || "rom-hack"; $("#dlFiles").textContent = `${b}.zip · inside: ${b}.z64 (play this), ${b}.ips, your project files and the original ROM`; };
  $("#dlName").oninput = prev; prev(); $("#dlDlg").showModal();
}
function doDownload() {
  const base = fileSafe($("#dlName").value) || "rom-hack"; S.name = $("#dlName").value.trim(); persist();
  let out;
  try { out = N64Rom.build(S.P, S.rom, { colors: S.colors, textures: S.textures, abilities: S.abilities, hat: S.hat, hatSize: S.hatSize }, S.segs); } catch (e) { toast(e.message); return; }
  const enc = new TextEncoder(), state = { colors: S.colors, textures: S.textures, tints: S.tints, abilities: S.abilities, hat: S.hat, hatSize: S.hatSize }; // tints: for reopening only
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
  if (S.P) renderChars();
  $("#viewArt").hidden = !S.P; if (!S.P) return;
  document.querySelectorAll("#tabs button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tab === S.tab)));
  $("#tabPictures").hidden = !texDefs().length; $("#tabAbilities").hidden = !abilityDefs().length; $("#tabHat").hidden = !hatDefs().length;
  $("#viewColours").hidden = S.tab !== "colours"; $("#viewPictures").hidden = S.tab !== "pictures"; $("#viewAbilities").hidden = S.tab !== "abilities"; $("#viewHat").hidden = S.tab !== "hat";
  $("#ownShades").checked = S.ownShades;
  if (S.tab === "colours") { renderPresets(); renderSlots(); } else if (S.tab === "pictures") renderPictures(); else if (S.tab === "hat") renderHat(); else renderAbilities();
  renderMario();
}
function renderPresets() {
  const box = $("#presets"); box.replaceChildren(el("span", { class: "label" }, "Start from"));
  const dots = main => el("span", { class: "dots" }, ...S.P.colors.slice(0, 2).map(c => el("i", { style: `background:${toCss(main(c))}` })));
  for (const [name, mains] of Object.entries(S.P.presets || {}))
    box.append(el("button", { type: "button", class: "btn", title: mains.abilities ? "Colours and abilities" : "Colours", onclick: () => applyPreset(name, mains) }, dots(c => mains[c.id] || orig(c).main), name, mains.abilities ? el("small", { class: "plus" }, "+ abilities") : null));
}

// ------------------------------------------------------------------ characters
// A character is the thing you make: a name, colours and pictures. Everything you change goes into the current one
// (saved on this device as you go); a character downloads as .json and opens back in.
//   {format: "rom-studio-n64-character/1", game, name, colors: {slot: {main, shade}}, pictures: {id: RGBA16 hex}, tints: {eyes},
//    abilities: {id: value} (only ones that aren't the game's own), hat: hatId ("" for his own cap)}
// `pictures` holds every picture that differs from the game's; `tints` only remembers the eye colour picker.
const CHARS = "rom-studio-n64-characters", CHAR_FORMAT = "rom-studio-n64-character/1";
const OLD_PALS = "rom-studio-n64-palettes"; // saved looks from before characters: moved in once
function charStore() {
  let st; try { st = JSON.parse(localStorage.getItem(CHARS) || "null"); } catch (e) { st = null; }
  st = st && Array.isArray(st.list) ? st : { list: [], current: {} };
  try {
    const old = JSON.parse(localStorage.getItem(OLD_PALS) || "null");
    if (Array.isArray(old)) {
      for (const p of old) st.list.push({ id: newId(), game: p.game, name: p.name, colors: p.colors || {}, pictures: p.textures || null, tints: p.tints || {}, at: p.at });
      localStorage.setItem(CHARS, JSON.stringify(st)); localStorage.removeItem(OLD_PALS);
    }
  } catch (e) { /* keep going without them */ }
  return st;
}
function keepStore(st) { try { localStorage.setItem(CHARS, JSON.stringify(st)); return true; } catch (e) { return false; } }
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const myChars = () => charStore().list.filter(c => c.game === S.P.id);
function uniqueName(base) { const names = new Set(myChars().map(c => c.name.toLowerCase())); let n = base, i = 2; while (names.has(n.toLowerCase())) n = `${base} ${i++}`; return n; }
// S <-> the stored character. A character saved before pictures were part of it (pictures: null) gets its pictures
// from the tints, so its moustache and eyes still match.
function saveCurrent() {
  if (!S.P || !S.charId) return;
  const st = charStore(), c = st.list.find(x => x.id === S.charId); if (!c) return;
  Object.assign(c, { name: S.name || c.name, colors: S.colors, pictures: S.textures, tints: S.tints, abilities: S.abilities, hat: S.hat, hatSize: S.hatSize, at: new Date().toISOString() });
  st.current[S.P.id] = S.charId;
  if (!keepStore(st) && !saveCurrent.warned) { saveCurrent.warned = true; toast("This browser won't keep characters (private mode, or full). Download them to keep them."); }
}
function loadChar(c) {
  S.charId = c.id; S.name = c.name; S.undo = []; S.redo = [];
  S.colors = {}; S.textures = {}; S.tints = {}; S.abilities = cleanAbilities(c.abilities); S.hat = N64Rom.cleanHat(S.P, c.hat); S.hatSize = N64Rom.cleanSize(S.P, c.hatSize); S.models = {};
  if (c.pictures) {
    for (const k of S.P.colors) if (c.colors[k.id]) setSlot(k, c.colors[k.id]);
    S.tints = { ...(c.tints || {}) };
    for (const t of texDefs()) if (c.pictures[t.id]) { words(t); setWords(t, N64Rom.hexWords(c.pictures[t.id])); }
  } else {
    withTints(() => { for (const k of S.P.colors) if (c.colors[k.id]) setSlot(k, c.colors[k.id]); });
    for (const td of tintDefs().filter(x => !x.slot)) { const to = (c.tints || {})[td.id]; if (to && to !== refHex(td)) { retint(td, null, to); S.tints[td.id] = to; } }
  }
}
function addChar(c, select = true) {
  const copy = x => JSON.parse(JSON.stringify(x || {}));
  const st = charStore(), rec = { id: newId(), game: S.P.id, name: uniqueName(c.name || "My character"), colors: copy(c.colors), pictures: c.pictures === null ? null : copy(c.pictures), tints: copy(c.tints), abilities: copy(c.abilities), hat: c.hat || "", hatSize: c.hatSize || 1, at: new Date().toISOString() };
  st.list.push(rec); keepStore(st);
  if (select) switchChar(rec.id);
  return rec;
}
function switchChar(id) {
  saveCurrent();
  const c = charStore().list.find(x => x.id === id); if (!c) return;
  loadChar(c); saveCurrent(); changed();
}
// on opening a ROM: pick up the current character for this game, or make the first one from what was there
function setupChars(state) {
  const st = charStore(), mine = st.list.filter(c => c.game === S.P.id);
  let c = mine.find(x => x.id === st.current[S.P.id]);
  const work = state && (Object.keys(state.colors || {}).length || Object.keys(state.textures || {}).length);
  if (!c && !work) c = mine[mine.length - 1]; // no current one yet, nothing in progress: the newest
  if (!c) { // first time with characters: what's in progress becomes one
    if (state?.name && mine.some(x => x.name.toLowerCase() === state.name.toLowerCase())) state = { ...state, name: `${state.name} (in progress)` };
    c = { id: newId(), game: S.P.id, name: state?.name || "My Mario", colors: state?.colors || {}, pictures: state?.textures || {}, tints: state?.tints || {}, abilities: state?.abilities || {}, hat: state?.hat || "", hatSize: state?.hatSize || 1, at: new Date().toISOString() };
    st.list.push(c); st.current[S.P.id] = c.id; keepStore(st);
  }
  loadChar(c);
}
function charJson(c) { return { format: CHAR_FORMAT, game: c.game, name: c.name, colors: c.colors, pictures: c.pictures || {}, tints: c.tints || {}, abilities: c.abilities || {}, hat: c.hat || "", hatSize: c.hatSize || 1 }; }
function downloadChar() {
  saveCurrent(); const c = charStore().list.find(x => x.id === S.charId); if (!c) return;
  const blob = new Blob([JSON.stringify(charJson(c), null, 1)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `${fileSafe(c.name) || "character"}.json` }); document.body.append(a); a.click(); a.remove();
}
// reads a character file (or an older saved look / palette), keeping only what this game has
const isCharFile = o => o && (o.format === CHAR_FORMAT || o.format === "rom-studio-n64-palette/1");
function readChar(o) {
  if (o.game !== S.P.id) throw new Error(`That's a character for ${o.game}, not ${S.P.game}.`);
  const hex = /^[0-9A-F]{6}$/i, colors = {}, tints = {}, src = o.pictures || o.textures;
  for (const c of S.P.colors) { const v = (o.colors || {})[c.id]; if (v && hex.test(v.main) && hex.test(v.shade)) colors[c.id] = { main: v.main.toUpperCase(), shade: v.shade.toUpperCase() }; }
  for (const td of tintDefs()) if (!td.slot && hex.test((o.tints || {})[td.id] || "")) tints[td.id] = o.tints[td.id].toUpperCase();
  let pictures = null;
  if (src) { pictures = {}; for (const t of texDefs()) { const h = src[t.id]; if (typeof h === "string" && h.length === t.w * t.h * 4 && /^[0-9A-F]+$/i.test(h)) pictures[t.id] = h.toUpperCase(); } }
  return { name: String(o.name || "Character").slice(0, 40), colors, pictures, tints, abilities: cleanAbilities(o.abilities), hat: N64Rom.cleanHat(S.P, o.hat), hatSize: N64Rom.cleanSize(S.P, o.hatSize) };
}
async function openChars(files) {
  let last = null;
  for (const f of files) {
    try { last = addChar(readChar(JSON.parse(await f.text())), false); }
    catch (e) { toast(`"${f.name}": ${e instanceof SyntaxError ? "not a character file" : e.message}`); }
  }
  if (last) { switchChar(last.id); toast(files.length > 1 ? `Opened ${files.length} characters` : `Opened ${last.name}`); }
}
function deleteChar() {
  const c = charStore().list.find(x => x.id === S.charId); if (!c) return;
  if (!confirm(`Delete "${c.name}"? Download it first if you want to keep it.`)) return;
  const st = charStore(); st.list = st.list.filter(x => x.id !== c.id); keepStore(st);
  const rest = st.list.filter(x => x.game === S.P.id);
  S.charId = null;
  if (rest.length) switchChar(rest[rest.length - 1].id); else { addChar({ name: "My Mario" }); }
  toast(`Deleted ${c.name}`);
}
function renderChars() {
  const box = $("#chars"); box.replaceChildren();
  const dots = c => el("span", { class: "dots" }, ...S.P.colors.slice(0, 2).map(k => el("i", { style: `background:${toCss(((c.id === S.charId ? S.colors : c.colors)[k.id] || orig(k)).main)}` })));
  for (const c of myChars())
    box.append(el("button", { type: "button", class: "btn char", "aria-pressed": String(c.id === S.charId), onclick: () => c.id !== S.charId && switchChar(c.id) }, dots(c), el("span", { class: "nm" }, c.id === S.charId ? S.name : c.name)));
  box.append(el("button", { type: "button", class: "btn", title: "A new character, starting from the game's own look", onclick: () => { addChar({ name: "New character" }); toast("New character. Rename it, then make it yours."); } }, "+ New"));
  if (document.activeElement !== $("#charName")) $("#charName").value = S.name;
  $("#previewName").textContent = S.name;
}
function applyPreset(name, mains) {
  checkpoint();
  withTints(() => { S.colors = {}; for (const c of S.P.colors) if (mains[c.id]) setSlot(c, { main: mains[c.id], shade: N64Rom.halfOf(mains[c.id]) }); });
  S.abilities = cleanAbilities(mains.abilities); // a preset is the whole starting point: its abilities, or the game's own
  S.hat = N64Rom.cleanHat(S.P, mains.hat); S.hatSize = N64Rom.cleanSize(S.P, mains.hatSize); S.models = {};
  changed(); toast(mains.abilities ? `${name}: colours and abilities` : `${name} colours`);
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
      el("button", { type: "button", class: "btn", disabled: !edited, title: `Back to #${o.main}`, onclick: () => { checkpoint(); withTints(() => delete S.colors[c.id]); changed(); } }, "Reset")));
  }
  // colours that live in pictures and have their own row (eye colour)
  for (const td of tintDefs().filter(x => !x.slot)) {
    const v = tintShown(td), edited = !!S.tints[td.id];
    const pick = el("input", { type: "color", value: toCss(v), "aria-label": `${td.label}: colour` });
    const set = (hex, commit) => {
      if (commit && before == null) before = snap();
      const from = S.tints[td.id] || null, to = hex === refHex(td) ? null : hex;
      retint(td, from, to); if (to) S.tints[td.id] = to; else delete S.tints[td.id];
      if (!commit) return renderMario();
      const was = before; before = null; if (snap() === was) return render();
      S.undo.push(was); if (S.undo.length > 100) S.undo.shift(); S.redo = []; changed();
    };
    pick.addEventListener("input", e => { if (before == null) before = snap(); set(fromCss(e.target.value), false); });
    pick.addEventListener("change", e => set(fromCss(e.target.value), true));
    box.append(el("div", { class: "slot" + (edited ? " edited" : "") },
      el("span", { class: "name" }, td.label), el("label", { class: "pick" }, pick, el("small", {}, "colour")), el("span", {}),
      el("output", {}, `#${v}`),
      el("button", { type: "button", class: "btn", disabled: !edited, onclick: () => { checkpoint(); retint(td, S.tints[td.id], null); delete S.tints[td.id]; changed(); } }, "Reset")));
  }
}
// Size and Shape in the preview: the profile's preview.scaleBy names abilities whose option scales him (`scale`
// uniformly, `xyz` per axis); their factors multiply.
function previewScale() {
  const k = [1, 1, 1];
  for (const id of (S.P.preview && S.P.preview.scaleBy) || []) {
    const a = abilityDefs().find(x => x.id === id), o = a && a.options.find(x => x.id === abilityOf(a)); if (!o) continue;
    for (let i = 0; i < 3; i++) k[i] *= o.xyz ? o.xyz[i] : o.scale;
  }
  return k;
}
// preview modes (the cap power-ups); each model is read once
const modes = () => (S.P && S.P.preview && S.P.preview.modes) || {};
// the unchanged model's bounds, so the camera stays put when the hat changes
function frameBounds() {
  if (!S.frame) { try { const m = N64Model.read(S.P, S.rom, S.segs, "normal"); N64Render.draw(document.createElement("canvas"), m, () => [0, 0, 0], { yaw: 0, pitch: 0 }); S.frame = m.bounds; } catch (e) { return null; } }
  return S.frame;
}
// what the preview reads: the ROM and unpacked segments, with the hat on (on copies)
function previewInputs() {
  if (!S.hat) return [S.rom, S.segs];
  if (!S.romPv) S.romPv = S.rom.slice();
  for (const o of S.P.hat.wings || []) S.romPv.set(S.rom.subarray(o, o + 6), o); // back to the original first
  N64Rom.hatPoints(S.P, S.rom, S.romPv, S.hat, S.hatSize);
  const segs = { ...S.segs }; segs[S.P.hat.seg] = N64Rom.applyHat(S.P, S.segs[S.P.hat.seg].slice(), S.hat, S.hatSize);
  return [S.romPv, segs];
}
function setMode(m) {
  if (!S.P || !S.P.preview) { S.model = null; return; }
  if (!(m in S.models)) { try { const [rom, segs] = previewInputs(); S.models[m] = N64Model.read(S.P, rom, segs, m); } catch (e) { console.error(e); S.models[m] = null; } }
  S.mode = m; S.model = S.models[m] || S.models.normal || null;
  const box = $("#modeSeg"); box.replaceChildren(); box.hidden = Object.keys(modes()).length < 2;
  for (const [k, v] of Object.entries(modes())) box.append(el("button", { type: "button", "aria-pressed": String(k === S.mode), onclick: () => { setMode(k); renderMario(); } }, v.label || k));
}
// Mario as the game draws him, from the ROM's own model, with the current colours. Drag to turn him.
function renderMario() {
  if (S.P && S.P.preview && !(S.mode in S.models)) setMode(S.mode); // after a reshape
  const c = $("#mario"); $("#previewPanel").hidden = !S.model; if (!S.model) return;
  const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round((r.width || 300) * dpr), h = Math.round((r.height || 380) * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const byId = Object.fromEntries(S.P.colors.map(x => [x.id, x]));
  for (const mt of S.model.textures) { // pictures you've painted replace the ROM's in the preview
    const t = texDefs().find(d => d.seg + ":" + d.at === mt.ref), h = t && S.textures[t.id];
    if (!h) { mt.px = mt.src; continue; }
    if (mt.hex !== h) { mt.hex = h; const w = N64Rom.hexWords(h), px = new Uint8ClampedArray(w.length * 4); w.forEach((x, i) => px.set([...rgbOf(x), x & 1 ? 255 : 0], i * 4)); mt.edited = px; }
    mt.px = mt.edited;
  }
  const k = previewScale();
  N64Render.draw(c, S.model, (id, role) => cur(byId[id])[role].match(/../g).map(x => parseInt(x, 16)), S.view, { bounds: frameBounds(), scale: k, marker: k.some(x => Math.abs(x - 1) > 1e-6) && S.tab !== "hat" ? "normal height" : null, zoom: S.tab === "hat" ? { factor: 1.6, at: 0.8 } : null });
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
function preview(c, v) { if (before == null) before = snap(); withTints(() => setSlot(c, v)); renderMario(); }
function commit(c, v) {
  const was = before ?? snap(); before = null;
  withTints(() => setSlot(c, v)); if (snap() === was) return render();
  S.undo.push(was); if (S.undo.length > 100) S.undo.shift(); S.redo = []; changed();
}

// ------------------------------------------------------------------ abilities
// S.abilities keeps only what differs from the game; anything unknown or out of range is dropped.
const abilityDefs = () => S.P.abilities || [];
function cleanAbilities(o) {
  const out = {};
  for (const a of abilityDefs()) {
    let v = (o || {})[a.id]; if (v == null) continue;
    if (a.kind === "choice" && !a.options.some(x => x.id === v)) continue;
    if (a.kind === "number") { v = Math.round(+v); if (!(v >= a.min && v <= a.max)) continue; }
    if (a.kind === "toggle") v = !!v;
    if (v !== a.default) out[a.id] = v;
  }
  return out;
}
const abilityOf = a => S.abilities[a.id] ?? a.default;
function setAbility(a, v) { checkpoint(); S.abilities = cleanAbilities({ ...S.abilities, [a.id]: v }); changed(); }
function renderAbilities() {
  const box = $("#abilityRows"); box.replaceChildren();
  for (const a of abilityDefs()) {
    const v = abilityOf(a), edited = a.id in S.abilities;
    let control, hint = "";
    if (a.kind === "choice") {
      control = el("div", { class: "seg", role: "group", "aria-label": a.label }, ...a.options.map(o => el("button", { type: "button", "aria-pressed": String(o.id === v), onclick: () => setAbility(a, o.id) }, o.label)));
      hint = a.options.find(o => o.id === v)?.hint || (v !== a.default ? a.hint || "" : "");
    } else if (a.kind === "number") {
      const n = el("input", { type: "number", min: a.min, max: a.max, step: 1, value: v, "aria-label": a.label, class: "num" });
      n.addEventListener("change", e => { const x = Math.round(+e.target.value); if (x >= a.min && x <= a.max) setAbility(a, x); else e.target.value = abilityOf(a); });
      control = el("div", { class: "stepper" },
        el("button", { type: "button", class: "btn", "aria-label": "fewer", disabled: v <= a.min, onclick: () => setAbility(a, v - 1) }, "−"), n,
        el("button", { type: "button", class: "btn", "aria-label": "more", disabled: v >= a.max, onclick: () => setAbility(a, v + 1) }, "+"));
    } else {
      const c = el("input", { type: "checkbox", "aria-label": a.label }); c.checked = !!v;
      c.addEventListener("change", e => setAbility(a, e.target.checked));
      control = el("label", { class: "own" }, c, v ? "On" : "Off");
      hint = v ? a.hint || "" : "";
    }
    box.append(el("div", { class: "ability" + (edited ? " edited" : "") }, el("span", { class: "name" }, a.label), control, el("span", { class: "hint" }, hint)));
  }
}

// ------------------------------------------------------------------ hat: a ready-made hat in place of the cap, looks only
const hatDefs = () => (S.P.hat && S.P.hats) || [];
function setHat(id) { if (id === S.hat) return; checkpoint(); S.hat = id; S.models = {}; changed(); }
function renderHat() {
  const box = $("#hatRows"); box.replaceChildren();
  const pick = (id, label) => el("button", { type: "button", class: "btn hat", "aria-pressed": String(S.hat === id), onclick: () => setHat(id) }, label);
  box.append(el("div", { class: "hats", role: "group", "aria-label": "Hat" }, pick("", "His own cap"), ...hatDefs().map(h => pick(h.id, h.label))));
  if (!S.hat) return;
  const z = S.P.hat.size, v = S.hatSize, out = el("output", {}, `×${v.toFixed(2)}`);
  const r = el("input", { type: "range", min: z.min, max: z.max, step: 0.05, value: v, "aria-label": "Hat size" });
  const set = x => { S.hatSize = N64Rom.cleanSize(S.P, x); S.models = {}; };
  r.addEventListener("input", e => { if (before == null) before = snap(); set(+e.target.value); out.textContent = `×${(+e.target.value).toFixed(2)}`; renderMario(); });
  r.addEventListener("change", e => { const was = before ?? snap(); before = null; set(+e.target.value); if (snap() === was) return; S.undo.push(was); if (S.undo.length > 100) S.undo.shift(); S.redo = []; changed(); });
  box.append(el("div", { class: "hatsize" + (v !== 1 ? " edited" : "") }, el("span", { class: "name" }, "Size"), r, out,
    el("button", { type: "button", class: "btn", disabled: v === 1, onclick: () => { checkpoint(); set(1); changed(); } }, "Reset")));
}

// ------------------------------------------------------------------ pictures
const curTex = () => texDefs()[S.tex] || texDefs()[0];
function drawWords(canvas, t, w, scale, grid) {
  canvas.width = t.w * scale; canvas.height = t.h * scale;
  const ctx = canvas.getContext("2d"); ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < w.length; i++) if (w[i] & 1) { ctx.fillStyle = cssOf(w[i]); ctx.fillRect((i % t.w) * scale, Math.floor(i / t.w) * scale, scale, scale); }
  if (grid) {
    ctx.strokeStyle = "rgba(0,0,0,.18)"; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = 1; k < t.w; k++) { ctx.moveTo(k * scale + .5, 0); ctx.lineTo(k * scale + .5, canvas.height); }
    for (let k = 1; k < t.h; k++) { ctx.moveTo(0, k * scale + .5); ctx.lineTo(canvas.width, k * scale + .5); }
    ctx.stroke();
  }
}
function renderPictures() {
  const list = $("#texList"); list.replaceChildren();
  texDefs().forEach((t, i) => {
    const c = el("canvas", { class: "checker" }); drawWords(c, t, words(t), 2, false);
    list.append(el("button", { type: "button", "aria-current": String(i === S.tex), onclick: () => pickTex(i) }, c, el("span", {}, t.label), S.textures[t.id] ? el("i", { class: "dot", title: "painted" }) : null));
  });
  const t = curTex(), w = words(t);
  $("#texTitle").textContent = t.label;
  const cell = 420 / Math.max(t.w, t.h); $(".canvasbox").style.cssText = `aspect-ratio: ${t.w} / ${t.h}; width: min(100%, ${Math.round(t.w * cell)}px)`;
  drawWords($("#paint"), t, w, 12, true);
  document.querySelectorAll("#toolSeg button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === S.tool)));
  document.querySelectorAll("#sizeSeg button").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.size === S.size)));
  $("#mirror").checked = S.mirror; $("#btnTexReset").disabled = !S.textures[t.id];
  // the picture's own colours, most used first, then the ink
  const count = new Map(); for (const x of w) if (x & 1) count.set(x, (count.get(x) || 0) + 1);
  const sw = $("#texSwatches"); sw.replaceChildren();
  sw.append(el("button", { type: "button", class: "sw clear", title: "See-through (shows the colour underneath)", "aria-pressed": String(S.tool === "erase"), onclick: () => { S.tool = "erase"; renderPictures(); } }));
  for (const x of [...count.keys()].sort((a, b) => count.get(b) - count.get(a)).slice(0, 15))
    sw.append(el("button", { type: "button", class: "sw", style: `background:${cssOf(x)}`, title: cssOf(x), "aria-pressed": String(S.tool !== "erase" && x === S.ink), onclick: () => { S.ink = x; if (S.tool === "erase" || S.tool === "pick") S.tool = "pen"; renderPictures(); } }));
  $("#inkIn").value = cssOf(S.ink);
}
// picking a power-up picture shows that power-up in the preview, and back to normal for the rest
function pickTex(i) {
  S.tex = i; const want = curTex().mode || "normal";
  if (want !== S.mode && (curTex().mode || S.mode !== "normal")) setMode(want);
  render();
}
function texel(ev) {
  const c = $("#paint"), r = c.getBoundingClientRect(), t = curTex();
  const x = Math.floor((ev.clientX - r.left) * t.w / r.width), y = Math.floor((ev.clientY - r.top) * t.h / r.height);
  return x < 0 || y < 0 || x >= t.w || y >= t.h ? null : [x, y];
}
function paintAt(ev, w) {
  const p = texel(ev); if (!p) return false;
  const t = curTex(), [x, y] = p, ink = S.tool === "erase" ? 0 : S.ink;
  if (S.tool === "pick") { const v = w[y * t.w + x]; if (v & 1) { S.ink = v; S.tool = "pen"; } else S.tool = "erase"; renderPictures(); return false; }
  const xs = S.mirror ? [x, t.w - 1 - x] : [x];
  if (S.tool === "fill") {
    let any = false;
    for (const sx of xs) {
      const from = w[y * t.w + sx]; if (from === ink) continue;
      const stack = [[sx, y]];
      while (stack.length) { const [a, b] = stack.pop(); if (a < 0 || b < 0 || a >= t.w || b >= t.h || w[b * t.w + a] !== from) continue; w[b * t.w + a] = ink; any = true; stack.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]); }
    }
    return any;
  }
  let any = false;
  for (const sx of xs) for (let dy = 0; dy < S.size; dy++) for (let dx = 0; dx < S.size; dx++) {
    const a = sx + (sx === x ? dx : -dx), b = y + dy; if (a < 0 || b < 0 || a >= t.w || b >= t.h) continue;
    if (w[b * t.w + a] !== ink) { w[b * t.w + a] = ink; any = true; }
  }
  return any;
}
function paintEvents() {
  const c = $("#paint"); let stroke = null;
  const show = () => { drawWords(c, curTex(), stroke.w, 12, true); setWords(curTex(), stroke.w); renderMario(); };
  c.addEventListener("pointerdown", ev => {
    if (!S.P) return; ev.preventDefault(); c.setPointerCapture(ev.pointerId);
    stroke = { before: snap(), w: words(curTex()), any: false };
    if (paintAt(ev, stroke.w)) { stroke.any = true; show(); }
    if (S.tool === "fill" || S.tool === "pick") end();
  });
  c.addEventListener("pointermove", ev => { if (stroke && (S.tool === "pen" || S.tool === "erase") && paintAt(ev, stroke.w)) { stroke.any = true; show(); } });
  const end = () => { if (!stroke) return; if (stroke.any) { S.undo.push(stroke.before); if (S.undo.length > 100) S.undo.shift(); S.redo = []; changed(); } stroke = null; };
  c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
  document.querySelectorAll("#toolSeg button").forEach(b => { b.onclick = () => { S.tool = b.dataset.tool; renderPictures(); }; });
  document.querySelectorAll("#sizeSeg button").forEach(b => { b.onclick = () => { S.size = +b.dataset.size; renderPictures(); }; });
  $("#mirror").onchange = e => { S.mirror = e.target.checked; };
  $("#inkIn").addEventListener("input", e => { const h = e.target.value; S.ink = wordOf(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)); if (S.tool === "erase" || S.tool === "pick") S.tool = "pen"; });
  $("#inkIn").addEventListener("change", () => renderPictures());
  $("#btnTexReset").onclick = () => { const t = curTex(); checkpoint(); delete S.textures[t.id]; changed(); toast(`${t.label}: back to the game's picture`); };
  // tint: the whole picture in the pencil colour, keeping its lights and darks (the brightest pixel gets the colour)
  $("#btnTexTint").onclick = () => {
    const t = curTex(), w = words(t), ink = rgbOf(S.ink); let top = 1;
    for (const x of w) if (x & 1) top = Math.max(top, lum(x));
    checkpoint();
    for (let i = 0; i < w.length; i++) if (w[i] & 1) { const f = lum(w[i]) / top; w[i] = wordOf(...ink.map(c => Math.min(255, c * f))); }
    setWords(t, w); changed(); toast(`${t.label}: tinted ${cssOf(S.ink)}`);
  };
  $("#btnTexClear").onclick = () => { const t = curTex(); checkpoint(); setWords(t, new Uint16Array(t.w * t.h)); changed(); toast(`${t.label}: cleared. See-through shows the colour underneath.`); };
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
  $("#charName").addEventListener("input", e => { S.name = e.target.value.slice(0, 40) || S.name; persist(); const b = $("#chars .char[aria-pressed=true] .nm"); if (b) b.textContent = S.name; $("#previewName").textContent = S.name; });
  $("#charName").addEventListener("change", e => { if (!e.target.value.trim()) e.target.value = S.name; });
  $("#btnCharCopy").onclick = () => { saveCurrent(); addChar({ name: `${S.name} copy`, colors: S.colors, pictures: S.textures, tints: S.tints, abilities: S.abilities, hat: S.hat, hatSize: S.hatSize }); toast("Copied. Change the copy all you like."); };
  $("#btnCharDown").onclick = downloadChar;
  $("#btnCharOpen").onclick = () => $("#fChar").click();
  $("#fChar").onchange = async e => { const fs = [...e.target.files]; if (fs.length && S.P) await openChars(fs); e.target.value = ""; };
  $("#btnCharDel").onclick = deleteChar;
  $("#dlDlg").addEventListener("close", () => { if ($("#dlDlg").returnValue === "ok") doDownload(); });
  document.addEventListener("keydown", e => {
    if (e.target.matches("input[type=text], textarea, select")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  });
  document.querySelectorAll("#tabs button").forEach(b => { b.onclick = () => { S.tab = b.dataset.tab; render(); }; });
  marioEvents(); paintEvents(); render();
  // a ROM inserted on the landing page (../index.html) opens as if it had been picked here; otherwise reopen the last one
  (window.RomHandoff ? RomHandoff.take() : Promise.resolve(null)).then(async f => {
    if (f) return openRom(f);
    const rom = await keptRom(); if (!rom || S.P) return;
    let saved = null; try { saved = JSON.parse(localStorage.getItem(STORE) || "null"); } catch (e) { /* nothing saved */ }
    useRom(rom, saved);
  });
}
init();
