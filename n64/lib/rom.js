// N64 ROM model for a profile ("n64-profile/1"): byte order, MIO0, the boot checksum, colours, building.
// No DOM. tools/n64_build.rb mirrors build() byte for byte (checked by dev/test_sm64.py).
(function (root) {
  // The first word tells the dump's byte order. .z64 is the console's own (big-endian); .v64 swaps each
  // 16-bit pair, .n64 reverses each 32-bit word. Everything here works on big-endian (.z64) bytes.
  const ORDERS = { "80371240": "z64", "37804012": "v64", "40123780": "n64" };
  const hex = (b, n) => Array.from(b.subarray(0, n), x => x.toString(16).padStart(2, "0")).join("");
  const order = bytes => (bytes.length >= 0x1000 ? ORDERS[hex(bytes, 4)] || null : null);
  function normalize(bytes) {
    const o = order(bytes); if (!o) return null;
    const rom = bytes.slice();
    if (o === "v64") for (let i = 0; i + 1 < rom.length; i += 2) { const t = rom[i]; rom[i] = rom[i + 1]; rom[i + 1] = t; }
    if (o === "n64") for (let i = 0; i + 3 < rom.length; i += 4) { rom.set([bytes[i + 3], bytes[i + 2], bytes[i + 1], bytes[i]], i); }
    return { rom, order: o };
  }
  function matches(P, rom) {
    if (rom.length !== P.rom.size) return false;
    return (P.rom.check || []).every(([off, h]) => h.match(/../g).every((x, i) => rom[off + i] === parseInt(x, 16)));
  }

  // MIO0 (Nintendo's LZ for N64 data): "MIO0", unpacked size, offset of the copy pairs, offset of the literal bytes,
  // then a bit stream (1 = literal, 0 = copy of (n >> 12) + 3 bytes from (n & 0xFFF) + 1 back).
  function mio0(r, at) {
    if (String.fromCharCode(r[at], r[at + 1], r[at + 2], r[at + 3]) !== "MIO0") throw new Error(`No MIO0 data at 0x${at.toString(16)}`);
    const u32 = o => ((r[o] << 24) | (r[o + 1] << 16) | (r[o + 2] << 8) | r[o + 3]) >>> 0;
    const size = u32(at + 4), out = new Uint8Array(size);
    let bits = at + 16, comp = at + u32(at + 8), raw = at + u32(at + 12), word = 0, left = 0, n = 0;
    while (n < size) {
      if (!left) { word = u32(bits); bits += 4; left = 32; }
      left--;
      if ((word >>> left) & 1) out[n++] = r[raw++];
      else {
        const v = (r[comp] << 8) | r[comp + 1]; comp += 2;
        let len = (v >> 12) + 3; const from = n - (v & 0xFFF) - 1;
        for (let k = 0; k < len && n < size; k++) out[n++] = out[from + k];
      }
    }
    return out;
  }

  // The boot code (CIC-6102, the one most games use) checks two words at 0x10 over the 1 MB after the boot code.
  function crc(rom) {
    let t1, t2, t3, t4, t5, t6; t1 = t2 = t3 = t4 = t5 = t6 = 0xF8CA4DDC;
    for (let i = 0x1000; i < 0x101000; i += 4) {
      const d = ((rom[i] << 24) | (rom[i + 1] << 16) | (rom[i + 2] << 8) | rom[i + 3]) >>> 0;
      if (((t6 + d) >>> 0) < t6) t4 = (t4 + 1) >>> 0;
      t6 = (t6 + d) >>> 0; t3 = (t3 ^ d) >>> 0;
      const s = d & 31, r = s ? ((d << s) | (d >>> (32 - s))) >>> 0 : d;
      t5 = (t5 + r) >>> 0;
      t2 = t2 > d ? (t2 ^ r) >>> 0 : (t2 ^ t6 ^ d) >>> 0;
      t1 = (t1 + ((t5 ^ d) >>> 0)) >>> 0;
    }
    return [(t6 ^ t4 ^ t3) >>> 0, (t5 ^ t2 ^ t1) >>> 0];
  }
  const put32 = (out, o, v) => { out[o] = v >>> 24; out[o + 1] = (v >>> 16) & 255; out[o + 2] = (v >>> 8) & 255; out[o + 3] = v & 255; };
  function fixCrc(out) { const [a, b] = crc(out); put32(out, 0x10, a); put32(out, 0x14, b); }

  // Each segment unpacked once per ROM: {id: Uint8Array}
  function decodeSegments(P, rom) { const o = {}; for (const s of P.segments) o[s.id] = mio0(rom, s.mio0); return o; }

  // Colours. A "lights1" slot is the N64's Lights1 struct: ambient (shade) RGB twice, then the light (main) RGB twice.
  const rgbHex = (d, o) => hex(d.subarray(o, o + 3), 3).toUpperCase();
  function slotColors(segs, c) { const d = segs[c.seg]; return { shade: rgbHex(d, c.at), main: rgbHex(d, c.at + 8) }; }
  function writeSlot(d, c, v) {
    for (const [k, offs] of [["shade", [0, 4]], ["main", [8, 12]]]) {
      if (!v[k]) continue;
      const rgb = v[k].match(/../g).map(x => parseInt(x, 16));
      for (const o of offs) d.set(rgb, c.at + o);
    }
  }
  // Default shade for a main colour: the game's own shades are exactly half the main colour.
  const halfOf = h => h.match(/../g).map(x => (parseInt(x, 16) >> 1).toString(16).padStart(2, "0")).join("").toUpperCase();

  // Pictures: RGBA16 words, big-endian; state keeps a changed picture as hex (4 digits a pixel, row by row)
  const texWords = (segs, t) => { const d = segs[t.seg], o = new Uint16Array(t.w * t.h); for (let i = 0; i < o.length; i++) o[i] = (d[t.at + 2 * i] << 8) | d[t.at + 2 * i + 1]; return o; };
  const wordsHex = w => Array.from(w, x => x.toString(16).padStart(4, "0")).join("").toUpperCase();
  const hexWords = h => Uint16Array.from(h.match(/..../g), x => parseInt(x, 16));
  // Abilities. In the code: "floats" = the top 16 bits of a float constant (a `lui`), rounded to the nearest value whose
  // low 16 bits are zero; "ints" = an `addiu`/`li` immediate (both at `at` + 2). In data: "values" = a big-endian number
  // of `bytes` bytes at `at`, round(base × factor). A choice's factor is its option's `scale` (÷ with `divide`), or
  // `xyz[axis]` for writes with an axis. Returns [romOffset, [bytes]] pairs.
  const f32hi = v => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v); return ((b.getUint32(0) + 0x8000) >>> 16) & 0xFFFF; };
  function abilityWrites(a, value) {
    const imm = (at, v) => [at + 2, [(v >> 8) & 255, v & 255]];
    if (a.kind === "choice") {
      const o = a.options.find(x => x.id === value) || a.options.find(x => x.id === a.default);
      const factor = w => w.axis != null ? o.xyz[w.axis] : o.scale;
      return [
        ...(a.floats || []).map(f => imm(f.at, f32hi(f.divide ? f.base / factor(f) : f.base * factor(f)))),
        ...(a.values || []).map(v => { const n = Math.round(v.base * factor(v)); return [v.at, Array.from({ length: v.bytes }, (_, i) => Math.floor(n / 2 ** (8 * (v.bytes - 1 - i))) & 255)]; }),
      ];
    }
    if (a.kind === "number") { const n = Math.max(a.min, Math.min(a.max, Math.round(+value))); return (a.ints || []).map(i => imm(i.at, n & 0xFFFF)); }
    if (a.kind === "toggle") return (a.ints || []).map(i => imm(i.at, value ? i.on : i.off));
    return [];
  }
  // Parts: reshape a piece of a model (the hat). `lists`: display lists (segmented addresses) whose vertices are the piece;
  // `points`: ROM offsets of s16 x, y, z positions that sit on it (the wings' geo nodes). Each control (a factor, 1 = as
  // is) scales `axes` around `pivot`, for points whose ORIGINAL position passes every `where` test ([axis, ">" or "<=",
  // value]); controls apply in order. Lighting normals are divided by the same factors and renormalized. Rounding is
  // floor(x + 0.5) and square roots are written out, so tools/n64_build.rb matches byte for byte.
  const s16at = (d, o) => ((d[o] << 8) | d[o + 1]) << 16 >> 16, s8 = x => x << 24 >> 24;
  const r16 = v => Math.max(-32768, Math.min(32767, Math.floor(v + 0.5)));
  function partVertexOffsets(d, segNo, lists) {
    const seen = new Set(), u32 = o => ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
    const walk = (a, depth) => {
      if ((a >>> 24) !== segNo || depth > 8) return;
      for (let pc = a & 0xFFFFFF; pc + 8 <= d.length; pc += 8) {
        const op = d[pc], w1 = u32(pc + 4);
        if (op === 0xB8) return;
        if (op === 0x06) { walk(w1, depth + 1); if (d[pc + 1] === 1) return; continue; }
        if (op === 0x04 && (w1 >>> 24) === segNo) { const n = (d[pc + 1] >> 4) + 1; for (let i = 0; i < n; i++) seen.add((w1 & 0xFFFFFF) + 16 * i); }
      }
    };
    for (const l of lists) walk(l, 0);
    return [...seen].sort((a, b) => a - b);
  }
  function reshape(part, vals, p) {
    const q = p.slice(), k = [1, 1, 1];
    for (const c of part.controls) {
      const f = vals[c.id]; if (f == null || f === 1) continue;
      for (const op of c.ops) {
        if (!(op.where || []).every(([a, cmp, v]) => (cmp === ">" ? p[a] > v : p[a] <= v))) continue;
        for (const a of op.axes) { q[a] = op.pivot[a] + (q[a] - op.pivot[a]) * f; k[a] *= f; }
      }
    }
    return [q, k];
  }
  const partSegNo = (P, part) => P.segments.find(s => s.id === part.seg).seg;
  function reshapeSegment(P, d, segId, parts) { // in place, on an unpacked segment copy
    for (const part of P.parts || []) {
      const vals = parts[part.id]; if (part.seg !== segId || !vals) continue;
      for (const o of partVertexOffsets(d, partSegNo(P, part), part.lists)) {
        const [q, k] = reshape(part, vals, [s16at(d, o), s16at(d, o + 2), s16at(d, o + 4)]);
        q.forEach((v, i) => { const w = r16(v); d[o + 2 * i] = (w >> 8) & 255; d[o + 2 * i + 1] = w & 255; });
        if (k[0] === 1 && k[1] === 1 && k[2] === 1) continue;
        const m = [0, 1, 2].map(i => s8(d[o + 12 + i]) / k[i]), len = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
        if (len > 0) m.forEach((x, i) => { d[o + 12 + i] = Math.max(-127, Math.min(127, Math.floor(x / len * 127 + 0.5))) & 255; });
      }
    }
  }
  function reshapePoints(P, out, parts) { // the ROM's own data (geo nodes)
    for (const part of P.parts || []) {
      const vals = parts[part.id]; if (!vals) continue;
      for (const o of part.points || []) {
        const [q] = reshape(part, vals, [s16at(out, o), s16at(out, o + 2), s16at(out, o + 4)]);
        q.forEach((v, i) => { const w = r16(v); out[o + 2 * i] = (w >> 8) & 255; out[o + 2 * i + 1] = w & 255; });
      }
    }
  }
  const cleanParts = (P, parts) => { // only controls that aren't 1, only parts that have one
    const o = {};
    for (const part of P.parts || []) {
      const v = {}; for (const c of part.controls) { const f = +((parts || {})[part.id] || {})[c.id]; if (f && f !== 1 && f >= c.min && f <= c.max) v[c.id] = f; }
      if (Object.keys(v).length) o[part.id] = v;
    }
    return o;
  };
  // state: {colors: {slotId: {main: "RRGGBB", shade: "RRGGBB"}}, textures: {textureId: hex}, abilities: {id: value},
  //         parts: {partId: {controlId: factor}}}
  // An edited segment is unpacked, patched, and stored uncompressed past the end of the original ROM; the level script
  // command that loaded it (LOAD_MIO0, 0x18) becomes LOAD_RAW (0x17) pointing at the new copy. Nothing is recompressed.
  function build(P, rom, state, segs) {
    segs = segs || decodeSegments(P, rom);
    const colors = state.colors || {}, texs = state.textures || {}, parts = cleanParts(P, state.parts);
    const touched = new Set([...P.colors.filter(c => colors[c.id]), ...(P.textures || []).filter(t => texs[t.id]), ...(P.parts || []).filter(p => parts[p.id])].map(c => c.seg));
    const abil = state.abilities || {}, writes = (P.abilities || []).filter(a => abil[a.id] != null && abil[a.id] !== a.default).flatMap(a => abilityWrites(a, abil[a.id]));
    const patch = out => { for (const [at, bytes] of writes) out.set(bytes, at); reshapePoints(P, out, parts); fixCrc(out); return out; };
    if (!touched.size) return patch(rom.slice());
    const out = new Uint8Array(P.rom.grow_to); out.set(rom);
    for (const s of P.segments) {
      if (!touched.has(s.id)) continue;
      const d = segs[s.id].slice();
      for (const c of P.colors) if (c.seg === s.id && colors[c.id]) writeSlot(d, c, colors[c.id]);
      for (const t of P.textures || []) if (t.seg === s.id && texs[t.id]) d.set(texs[t.id].match(/../g).map(x => parseInt(x, 16)), t.at);
      reshapeSegment(P, d, s.id, parts);
      if (s.to + d.length > out.length) throw new Error(`${s.label} doesn't fit in the grown ROM.`);
      out.set(d, s.to);
      out.set([0x17, 0x0C, 0x00, s.seg], s.load); put32(out, s.load + 4, s.to); put32(out, s.load + 8, s.to + d.length);
    }
    return patch(out);
  }
  root.N64Rom = { normalize, order, matches, mio0, crc, fixCrc, decodeSegments, slotColors, halfOf, texWords, wordsHex, hexWords, abilityWrites, f32hi, cleanParts, reshapeSegment, reshapePoints, partVertexOffsets, build };
})(typeof window !== "undefined" ? window : globalThis);
