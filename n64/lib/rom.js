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
  // state: {colors: {slotId: {main: "RRGGBB", shade: "RRGGBB"}}, textures: {textureId: hex}, abilities: {id: value}}
  // An edited segment is unpacked, patched, and stored uncompressed past the end of the original ROM; the level script
  // command that loaded it (LOAD_MIO0, 0x18) becomes LOAD_RAW (0x17) pointing at the new copy. Nothing is recompressed.
  function build(P, rom, state, segs) {
    segs = segs || decodeSegments(P, rom);
    const colors = state.colors || {}, texs = state.textures || {};
    const touched = new Set([...P.colors.filter(c => colors[c.id]), ...(P.textures || []).filter(t => texs[t.id])].map(c => c.seg));
    const abil = state.abilities || {}, writes = (P.abilities || []).filter(a => abil[a.id] != null && abil[a.id] !== a.default).flatMap(a => abilityWrites(a, abil[a.id]));
    const patch = out => { for (const [at, bytes] of writes) out.set(bytes, at); fixCrc(out); return out; };
    if (!touched.size) return patch(rom.slice());
    const out = new Uint8Array(P.rom.grow_to); out.set(rom);
    for (const s of P.segments) {
      if (!touched.has(s.id)) continue;
      const d = segs[s.id].slice();
      for (const c of P.colors) if (c.seg === s.id && colors[c.id]) writeSlot(d, c, colors[c.id]);
      for (const t of P.textures || []) if (t.seg === s.id && texs[t.id]) d.set(texs[t.id].match(/../g).map(x => parseInt(x, 16)), t.at);
      if (s.to + d.length > out.length) throw new Error(`${s.label} doesn't fit in the grown ROM.`);
      out.set(d, s.to);
      out.set([0x17, 0x0C, 0x00, s.seg], s.load); put32(out, s.load + 4, s.to); put32(out, s.load + 8, s.to + d.length);
    }
    return patch(out);
  }
  root.N64Rom = { normalize, order, matches, mio0, crc, fixCrc, decodeSegments, slotColors, halfOf, texWords, wordsHex, hexWords, abilityWrites, f32hi, build };
})(typeof window !== "undefined" ? window : globalThis);
