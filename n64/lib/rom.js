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
  function partVertexOffsets(d, segNo, lists) { // the vertices a set of display lists loads (calls followed)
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
  // Hats (profile.hat + profile.hats): a ready-made hat goes on in place of the cap. The cap's brim folds back
  // (vertices past hat.fold.max on hat.fold.axis are pulled to it) and what's left of the cap stays under the hat,
  // lit with the hair's colours, so nothing shows through. The hat's own list is lit with the cap's colours.
  // Everything new goes in the segment's spare room (hat.spare: data the game never draws), so the segment keeps
  // its size (a bigger Mario runs the game out of memory): copies of the cap lists, the hat's vertices and list, and
  // one short list per cap that runs both; each cap list becomes a call to that. The emblem patches move to the hat.
  // Size: in the hat frame (u up, f forward, s sideways), u above keep.u and the radius past keep.r scale by k, so
  // the hat still fits his head. Normals: the scaled directions' components divide by k, then renormalize.
  // Same operations in the same order as tools/n64_build.rb, so the bytes match.
  function hatSized(F, p, n, k) {
    const [cx, cy] = F.center, [ux, uy] = F.up, [fx, fy] = F.fwd;
    const dx = p[0] - cx, dy = p[1] - cy;
    let u = dx * ux + dy * uy, f = dx * fx + dy * fy, s = p[2], ku = 1, kr = 1;
    if (u > F.keep.u) { u = F.keep.u + (u - F.keep.u) * k; ku = k; }
    const r = Math.sqrt(f * f + s * s);
    let rf = 0, rs = 0;
    if (r > F.keep.r) { const g = (F.keep.r + (r - F.keep.r) * k) / r; rf = f / r; rs = s / r; f = f * g; s = s * g; kr = k; }
    const q = [cx + ux * u + fx * f, cy + uy * u + fy * f, s];
    if (!n) return q;
    let nu = n[0] * ux + n[1] * uy, nf = n[0] * fx + n[1] * fy, ns = n[2];
    nu = nu / ku;
    const nr = nf * rf + ns * rs, dr = nr / kr - nr; nf = nf + dr * rf; ns = ns + dr * rs;
    const m = [ux * nu + fx * nf, uy * nu + fy * nf, ns], len = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
    return [q, len > 0 ? m.map(x => x / len) : [0, 0, 0]];
  }
  const rnd = v => Math.max(-32768, Math.min(32767, Math.floor(v + 0.5)));
  function sizedVerts(F, bytes, k) {
    if (k === 1) return bytes;
    const out = bytes.slice();
    for (let o = 0; o + 16 <= out.length; o += 16) {
      const [q, n] = hatSized(F, [s16at(out, o), s16at(out, o + 2), s16at(out, o + 4)], [s8(out[o + 12]), s8(out[o + 13]), s8(out[o + 14])], k);
      q.forEach((v, i) => { const w = rnd(v); out[o + 2 * i] = (w >> 8) & 255; out[o + 2 * i + 1] = w & 255; });
      n.forEach((v, i) => { out[o + 12 + i] = Math.max(-127, Math.min(127, Math.floor(v * 127 + 0.5))) & 255; });
    }
    return out;
  }
  const cleanSize = (P, k) => { const z = (P.hat || {}).size; k = +k; return z && k && k !== 1 && k >= z.min && k <= z.max ? k : 1; };
  const hatStyle = (P, id) => (P.hats || []).find(h => h.id === id) || null;
  const cleanHat = (P, id) => (P.hat && hatStyle(P, id) ? id : "");
  function applyHat(P, d, id, size) {
    const H = P.hat, style = hatStyle(P, id); if (!H || !style) return d;
    const k = cleanSize(P, size), segNo = P.segments.find(s => s.id === H.seg).seg, base = segNo * 0x1000000, at = a => a & 0xFFFFFF;
    const { axis, max } = H.fold;
    for (const o of partVertexOffsets(d, segNo, H.caps)) if (s16at(d, o + 2 * axis) > max) d.set([(max >> 8) & 255, max & 255], o + 2 * axis);
    const w = (a, b) => [a >>> 24, (a >>> 16) & 255, (a >>> 8) & 255, a & 255, b >>> 24, (b >>> 16) & 255, (b >>> 8) & 255, b & 255];
    const END = w(0xB8000000, 0), call = a => w(0x06000000, a);
    const light = slot => [...w(0x03860010, base + slot + 8), ...w(0x03880010, base + slot)];
    const room = H.spare.map(([from, to]) => [from, to]), out = d; // the segment keeps its size: the hat goes in spare room
    const add = bytes => {
      const r = room.find(([from, to]) => to - from >= bytes.length); if (!r) throw new Error(`The ${style.label} doesn't fit.`);
      const a = r[0]; out.set(bytes, a); r[0] += (bytes.length + 7) & ~7; return base + a;
    };
    const listBytes = a => { let e = at(a); while (d[e] !== 0xB8) e += 8; return d.slice(at(a), e + 8); };
    const copies = H.caps.map(a => add(listBytes(a)));
    const list = [], tris = [];
    for (const b of style.batches) {
      const vb = sizedVerts(H.frame, Uint8Array.from(b.v.match(/../g).map(x => parseInt(x, 16))), k), v = add(vb), n = b.v.length / 32;
      const pt = i => [s16at(vb, 16 * i), s16at(vb, 16 * i + 2), s16at(vb, 16 * i + 4)];
      for (let i = 0; i < b.t.length; i += 3) tris.push([pt(b.t[i]), pt(b.t[i + 1]), pt(b.t[i + 2])]);
      list.push(...w(0x04000000 | ((n - 1) << 20) | (n * 16), v));
      for (let i = 0; i < b.t.length; i += 3) list.push(...w(0xBF000000, (b.t[i] * 10 << 16) | (b.t[i + 1] * 10 << 8) | b.t[i + 2] * 10));
    }
    const hatList = add([...list, ...END]);
    const runs = copies.map(c => add([...light(H.lights.under), ...call(c), ...light(H.lights.hat), ...call(hatList), ...END]));
    H.caps.forEach((a, i) => out.set([...call(runs[i]), ...END], at(a)));
    if (style.emblem) { // lit as the hat (the lights left over from the body part drawn before can differ)
      moveEmblems(P, out, segNo, onSurface(H, tris, k === 1 ? style.emblem : hatSized(H.frame, style.emblem, null, k)));
      for (const a of H.emblems || []) { const c = add(listBytes(a)); out.set([...light(H.lights.hat), ...call(c), ...END], at(a)); }
    }
    else for (const a of H.emblems || []) out.set(END, at(a));
    return out;
  }
  // The emblem patch moves onto the hat's front as a flat decal: its centroid and average normal are found, each vertex
  // is turned (Rodrigues) so that normal faces the frame's forward, flattened onto the plane through the hat's emblem
  // spot lifted hat.emblemLift forward, and given the forward normal. Same operations in tools/n64_build.rb.
  // The outermost point of the hat on the forward line through a spot (Moller-Trumbore against every triangle).
  function onSurface(H, tris, spot) {
    const N = [H.frame.fwd[0], H.frame.fwd[1], 0], o = [spot[0] - N[0] * 300, spot[1] - N[1] * 300, spot[2]];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let best = -1;
    for (const [a, b, c] of tris) {
      const e1 = sub(b, a), e2 = sub(c, a), p = cross(N, e2), det = dot(e1, p); if (Math.abs(det) < 1e-9) continue;
      const tv = sub(o, a), u = dot(tv, p) / det; if (u < 0 || u > 1) continue;
      const q = cross(tv, e1), v = dot(N, q) / det; if (v < 0 || u + v > 1) continue;
      const t = dot(e2, q) / det; if (t > best) best = t;
    }
    return best < 0 ? spot : [o[0] + N[0] * best, o[1] + N[1] * best, o[2]];
  }
  function moveEmblems(P, d, segNo, spot) {
    const H = P.hat, N = [H.frame.fwd[0], H.frame.fwd[1], 0];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const list of H.emblems || []) {
      const offs = partVertexOffsets(d, segNo, [list]); if (!offs.length) continue;
      const ps = offs.map(o => [s16at(d, o), s16at(d, o + 2), s16at(d, o + 4)]), ns = offs.map(o => [s8(d[o + 12]), s8(d[o + 13]), s8(d[o + 14])]);
      const c = [0, 1, 2].map(i => ps.reduce((t, p) => t + p[i], 0) / ps.length);
      let n0 = [0, 1, 2].map(i => ns.reduce((t, n) => t + n[i], 0));
      const l0 = Math.sqrt(dot(n0, n0)); n0 = n0.map(x => x / l0);
      const ax = [n0[1] * N[2] - n0[2] * N[1], n0[2] * N[0] - n0[0] * N[2], n0[0] * N[1] - n0[1] * N[0]];
      const sn = Math.sqrt(dot(ax, ax)), cs = dot(n0, N), kk = sn > 0 ? ax.map(x => x / sn) : [0, 0, 0];
      const turn = v => { const kv = dot(kk, v), x = [kk[1] * v[2] - kk[2] * v[1], kk[2] * v[0] - kk[0] * v[2], kk[0] * v[1] - kk[1] * v[0]];
        return [0, 1, 2].map(i => v[i] * cs + x[i] * sn + kk[i] * kv * (1 - cs)); };
      const base = [0, 1, 2].map(i => spot[i] + N[i] * H.emblemLift);
      offs.forEach((o, j) => {
        const t = turn([ps[j][0] - c[0], ps[j][1] - c[1], ps[j][2] - c[2]]), h = dot(t, N), m = N.map(x => x * 127);
        const q = [0, 1, 2].map(i => t[i] - N[i] * h); // flat, facing forward
        q.forEach((v, i) => { const w = rnd(base[i] + v); d[o + 2 * i] = (w >> 8) & 255; d[o + 2 * i + 1] = w & 255; });
        m.forEach((v, i) => { d[o + 12 + i] = Math.max(-127, Math.min(127, Math.floor(v + 0.5))) & 255; });
      });
    }
  }
  function hatPoints(P, rom, out, id, size) { // the ROM's own data that sits on the hat (the wing cap's wings): [x, y, ±z]
    const H = P.hat, style = hatStyle(P, id); if (!H || !style) return;
    const k = cleanSize(P, size), [x, y, z] = (k === 1 ? style.wings : hatSized(H.frame, style.wings, null, k)).map(rnd);
    for (const o of H.wings || []) {
      const sz = s16at(rom, o + 4) < 0 ? -z : z;
      [x, y, sz].forEach((v, i) => out.set([(v >> 8) & 255, v & 255], o + 2 * i));
    }
  }
  // state: {colors: {slotId: {main: "RRGGBB", shade: "RRGGBB"}}, textures: {textureId: hex}, abilities: {id: value},
  //         hat: hatId, hatSize: factor (1 = as made)}
  // An edited segment is unpacked, patched, and stored uncompressed past the end of the original ROM; the level script
  // command that loaded it (LOAD_MIO0, 0x18) becomes LOAD_RAW (0x17) pointing at the new copy. Nothing is recompressed.
  function build(P, rom, state, segs) {
    segs = segs || decodeSegments(P, rom);
    const colors = state.colors || {}, texs = state.textures || {}, hat = cleanHat(P, state.hat), size = cleanSize(P, state.hatSize);
    const touched = new Set([...P.colors.filter(c => colors[c.id]), ...(P.textures || []).filter(t => texs[t.id]), ...(hat ? [P.hat] : [])].map(c => c.seg));
    const abil = state.abilities || {}, writes = (P.abilities || []).filter(a => abil[a.id] != null && abil[a.id] !== a.default).flatMap(a => abilityWrites(a, abil[a.id]));
    const patch = out => { for (const [at, bytes] of writes) out.set(bytes, at); hatPoints(P, rom, out, hat, size); fixCrc(out); return out; };
    if (!touched.size) return patch(rom.slice());
    const out = new Uint8Array(P.rom.grow_to); out.set(rom);
    for (const s of P.segments) {
      if (!touched.has(s.id)) continue;
      let d = segs[s.id].slice();
      for (const c of P.colors) if (c.seg === s.id && colors[c.id]) writeSlot(d, c, colors[c.id]);
      for (const t of P.textures || []) if (t.seg === s.id && texs[t.id]) d.set(texs[t.id].match(/../g).map(x => parseInt(x, 16)), t.at);
      if (hat && P.hat.seg === s.id) d = applyHat(P, d, hat, size);
      if (s.to + d.length > out.length) throw new Error(`${s.label} doesn't fit in the grown ROM.`);
      out.set(d, s.to);
      out.set([0x17, 0x0C, 0x00, s.seg], s.load); put32(out, s.load + 4, s.to); put32(out, s.load + 8, s.to + d.length);
    }
    return patch(out);
  }
  root.N64Rom = { normalize, order, matches, mio0, crc, fixCrc, decodeSegments, slotColors, halfOf, texWords, wordsHex, hexWords, abilityWrites, f32hi, partVertexOffsets, cleanHat, cleanSize, applyHat, hatPoints, build };
})(typeof window !== "undefined" ? window : globalThis);
