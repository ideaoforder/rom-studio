// N64 model reader for the preview: walks a geo layout (the scene graph), poses it with one frame of an animation,
// and runs its F3D display lists the way the RSP would, keeping the 16-entry vertex buffer and the lights between
// lists (Mario's "shared" lists reuse vertices loaded by the previous part, which is how his joints bend).
// Output is triangles in model space; colours stay symbolic (the colour slot that lit each vertex) so the page can
// recolour without re-reading. No DOM. Only what Mario's model uses is implemented.
(function (root) {
  const s16 = (d, o) => ((d[o] << 8) | d[o + 1]) << 16 >> 16;
  const u16 = (d, o) => (d[o] << 8) | d[o + 1];
  const u32 = (d, o) => ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;

  // 4x4 row-vector matrices (v' = v * M), as the game's math_util does
  const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const mul = (a, b) => { const o = new Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c]; o[r * 4 + c] = s; } return o; };
  const ang = a => a * Math.PI / 32768;
  function rotTrans(t, r) { // mtxf_rotate_xyz_and_translate
    const sx = Math.sin(ang(r[0])), cx = Math.cos(ang(r[0])), sy = Math.sin(ang(r[1])), cy = Math.cos(ang(r[1])), sz = Math.sin(ang(r[2])), cz = Math.cos(ang(r[2]));
    return [cy * cz, cy * sz, -sy, 0,
      sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy, 0,
      cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy, 0,
      t[0], t[1], t[2], 1];
  }
  const scaleM = s => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];

  // ---- geo layout -> node tree. Commands we don't draw still have to be skipped by their size.
  function geoTree(seg, start) {
    const rootNode = { kids: [] }, stack = [rootNode], ret = []; let at = start, last = null;
    const add = n => { n.kids = []; stack[stack.length - 1].kids.push(n); last = n; };
    for (let guard = 0; guard < 5000; guard++) {
      const [d, o] = seg(at), op = d[o], p = d[o + 1];
      switch (op) {
        case 0x00: ret.push(at + 8); at = u32(d, o + 4); continue;                       // branch and link
        case 0x01: return rootNode;                                                         // end
        case 0x02: if (p === 1) ret.push(at + 8); at = u32(d, o + 4); continue;             // branch
        case 0x03: if (!ret.length) return rootNode; at = ret.pop(); continue;              // return
        case 0x04: stack.push(last); at += 4; continue;
        case 0x05: stack.pop(); at += 4; continue;
        case 0x08: add({ t: "group" }); at += 12; continue;
        case 0x0B: case 0x0C: case 0x17: case 0x20: add({ t: "group" }); at += 4; continue;
        case 0x0D: add({ t: "group" }); at += 8; continue;
        case 0x0E: add({ t: "switch" }); at += 8; continue;                                 // we always draw case 0
        case 0x10: { // translate and/or rotate (angles in degrees); for Mario, only the wing cap's wings
          const kind = (p >> 4) & 7, dl = p & 0x80, size = [16, 8, 8, 4][kind] + (dl ? 4 : 0);
          const v = k => s16(d, o + k), deg = k => v(k) * 32768 / 180;
          const n = { t: "trot", layer: p & 0x0F,
            tr: kind === 0 ? [v(4), v(6), v(8)] : kind === 1 ? [v(2), v(4), v(6)] : [0, 0, 0],
            rot: kind === 0 ? [deg(10), deg(12), deg(14)] : kind === 2 ? [deg(2), deg(4), deg(6)] : kind === 3 ? [0, deg(2), 0] : [0, 0, 0] };
          if (dl) n.dl = u32(d, o + size - 4);
          add(n); at += size; continue;
        }
        case 0x11: case 0x12: case 0x14: { // translate / rotate (degrees) / billboard
          const deg = op === 0x12 ? 32768 / 180 : 1;
          const n = { t: op === 0x11 ? "translate" : op === 0x12 ? "rotate" : "group", v: [s16(d, o + 2) * deg, s16(d, o + 4) * deg, s16(d, o + 6) * deg], layer: p & 0x7F };
          if (p & 0x80) n.dl = u32(d, o + 8);
          add(n); at += p & 0x80 ? 12 : 8; continue;
        }
        case 0x13: add({ t: "part", v: [s16(d, o + 2), s16(d, o + 4), s16(d, o + 6)], dl: u32(d, o + 8) || null, layer: p & 0x7F }); at += 12; continue;
        case 0x15: add({ t: "dl", dl: u32(d, o + 4), layer: p & 0x7F }); at += 8; continue;
        case 0x16: case 0x18: case 0x19: add({ t: "group" }); at += 8; continue;
        case 0x1C: add({ t: "group" }); at += 12; continue;
        case 0x1D: { const n = { t: "scale", s: u32(d, o + 4) / 65536, layer: p & 0x7F }; if (p & 0x80) n.dl = u32(d, o + 8); add(n); at += p & 0x80 ? 12 : 8; continue; }
        default: throw new Error(`Unknown geo command 0x${op.toString(16)} at 0x${at.toString(16)}`);
      }
    }
    throw new Error("Geo layout didn't end");
  }

  // ---- one animation frame: per animated part, in drawing order, [translation for the first part only] + rotation
  function animReader(d, base, frame) {
    const flags = s16(d, base), values = base + u32(d, base + 12), index = base + u32(d, base + 16);
    let attr = index, first = true;
    const next = () => { const n = u16(d, attr), off = u16(d, attr + 2); attr += 4; return s16(d, values + 2 * (off + (frame < n ? frame : n - 1))); };
    return part => {
      const t = part.v.slice(), r = [0, 0, 0];
      if (first) { // the root carries the animation's translation (flags 0: all three axes)
        first = false;
        if (flags & 0x08) { attr += 4; t[1] += next(); attr += 4; } // ANIM_FLAG_HOR_TRANS: vertical only
        else if (flags & 0x10) { t[0] += next(); attr += 4; t[2] += next(); } // ANIM_FLAG_VERT_TRANS: lateral only
        else if (flags & 0x40) attr += 12; // ANIM_FLAG_6: none
        else { t[0] += next(); t[1] += next(); t[2] += next(); }
      }
      r[0] = next(); r[1] = next(); r[2] = next();
      return rotTrans(t, r);
    };
  }

  // ---- F3D display lists
  // mode: a key of P.preview.modes ({geo, wings}); default: P.preview.geo
  function read(P, rom, segs, mode) {
    const pv = P.preview, map = {}, M0 = (pv.modes && pv.modes[mode]) || { geo: pv.geo }, withWings = !!M0.wings;
    for (const [k, v] of Object.entries(pv.segments)) map[parseInt(k, 16)] = typeof v === "string" ? [segs[v], 0] : [rom, v];
    const seg = a => { const m = map[a >>> 24]; if (!m) throw new Error(`Segment 0x${(a >>> 24).toString(16)} isn't mapped`); return [m[0], m[1] + (a & 0xFFFFFF)]; };
    const slotAt = {}; // segment offset of a Lights1 -> colour slot id
    for (const c of P.colors) slotAt[c.seg + ":" + c.at] = c.id;
    const segName = a => Object.entries(pv.segments).find(([k]) => parseInt(k, 16) === a >>> 24)?.[1];
    const lightRef = (a, delta) => { const id = slotAt[segName(a) + ":" + ((a & 0xFFFFFF) - delta)]; if (id) return id; const [d, o] = seg(a); return [d[o], d[o + 1], d[o + 2]]; };

    const verts = [], tris = [], textures = [], texKey = new Map();
    const buf = new Array(32).fill(-1);
    const st = { amb: [0, 0, 0], dif: [255, 255, 255], tex: false, timg: 0, tw: 32, th: 32, ss: 1, ts: 1, geom: 0x2000 | 0x20000, layer: 1 };
    const G_CULL_BACK = 0x2000, G_TEXTURE_GEN = 0x40000;
    function texture() {
      const key = st.timg + ":" + st.tw + "x" + st.th; if (texKey.has(key)) return texKey.get(key);
      const [d, o] = seg(st.timg), px = new Uint8ClampedArray(st.tw * st.th * 4);
      for (let i = 0; i < st.tw * st.th; i++) { const c = u16(d, o + 2 * i); px.set([((c >> 11) & 31) * 255 / 31, ((c >> 6) & 31) * 255 / 31, ((c >> 1) & 31) * 255 / 31, c & 1 ? 255 : 0], i * 4); }
      textures.push({ w: st.tw, h: st.th, px, src: px, ref: segName(st.timg) + ":" + (st.timg & 0xFFFFFF) }); texKey.set(key, textures.length - 1); return textures.length - 1;
    }
    function run(addr, M, depth) {
      if (depth > 16) throw new Error("Display lists nest too deep");
      for (let pc = addr; ; pc += 8) {
        const [d, o] = seg(pc), op = d[o], w1 = u32(d, o + 4);
        if (op === 0xB8) return;                                                            // end
        if (op === 0x06) { run(w1, M, depth + 1); if (d[o + 1] === 1) return; continue; }  // call / jump
        if (op === 0x03) {                                                                  // movemem: lights
          if (d[o + 1] === 0x86) st.dif = lightRef(w1, 8); else if (d[o + 1] === 0x88) st.amb = lightRef(w1, 0);
          continue;
        }
        if (op === 0xB7) { st.geom |= w1; continue; }                                       // set / clear geometry mode
        if (op === 0xB6) { st.geom &= ~w1; continue; }
        if (op === 0xBB) { st.tex = (d[o + 3] & 1) === 1; st.ss = (w1 >>> 16) / 65536; st.ts = (w1 & 0xFFFF) / 65536; continue; }
        if (op === 0xFD) { st.timg = w1; continue; }
        if (op === 0xF2) { st.tw = ((w1 >>> 12) & 0xFFF) / 4 + 1; st.th = (w1 & 0xFFF) / 4 + 1; continue; }
        if (op === 0x04) {                                                                  // vertices, transformed now
          const n = (d[o + 1] >> 4) + 1, v0 = d[o + 1] & 15, [vd, vo] = seg(w1);
          for (let i = 0; i < n; i++) {
            const b = vo + i * 16, x = s16(vd, b), y = s16(vd, b + 2), z = s16(vd, b + 4);
            const nx = (vd[b + 12] << 24 >> 24), ny = (vd[b + 13] << 24 >> 24), nz = (vd[b + 14] << 24 >> 24);
            const p = [x * M[0] + y * M[4] + z * M[8] + M[12], x * M[1] + y * M[5] + z * M[9] + M[13], x * M[2] + y * M[6] + z * M[10] + M[14]];
            let q = [nx * M[0] + ny * M[4] + nz * M[8], nx * M[1] + ny * M[5] + nz * M[9], nx * M[2] + ny * M[6] + nz * M[10]];
            const l = Math.hypot(...q) || 1; q = q.map(c => c / l);
            verts.push({ p, n: q, uv: [s16(vd, b + 8) / 32 * st.ss, s16(vd, b + 10) / 32 * st.ts], amb: st.amb, dif: st.dif });
            buf[v0 + i] = verts.length - 1;
          }
          continue;
        }
        if (op === 0xBF) {
          // how a textured triangle combines: "blend" = picture over the shading by its alpha (Mario's face, buttons),
          // "decal" = the picture alone, see-through where it's clear (the alpha layer: wings), "env" = the picture
          // wrapped by the normals (G_TEXTURE_GEN: metal Mario)
          const how = !st.tex ? null : st.geom & G_TEXTURE_GEN ? "env" : st.layer === 4 ? "decal" : "blend";
          tris.push({ v: [d[o + 5] / 10, d[o + 6] / 10, d[o + 7] / 10].map(i => buf[i]), tex: st.tex ? texture() : -1, how, twoSided: !(st.geom & G_CULL_BACK) });
          continue;
        }
        // everything else (syncs, combine mode, tile setup, geometry mode) doesn't change the shape
      }
    }
    const layerOk = l => l == null || l === 1 || (withWings && l === 4);                 // opaque, plus the wings' alpha layer
    function walk(n, M, anim) {
      if (n.t === "trot" && !withWings) return;                                            // the game hides these without the wing cap
      let m = M;
      if (n.t === "part") m = mul(anim(n), M);
      else if (n.t === "trot") m = mul(rotTrans(n.tr, n.rot), M);
      else if (n.t === "translate") m = mul(rotTrans(n.v, [0, 0, 0]), M);
      else if (n.t === "rotate") m = mul(rotTrans([0, 0, 0], n.v), M);
      else if (n.t === "scale") m = mul(scaleM(n.s), M);
      if (n.dl && layerOk(n.layer)) { st.layer = n.layer ?? 1; run(n.dl, m, 0); }
      if (n.t === "switch") { if (n.kids[0]) walk(n.kids[0], m, anim); return; }
      for (const k of n.kids) walk(k, m, anim);
    }
    const tree = geoTree(seg, M0.geo);
    const t = pv.anim, at = t.table + u32(rom, t.table + 8 + t.index * 8);
    walk(tree, ident(), animReader(rom, at, t.frame || 0));
    return { verts, tris: tris.filter(x => x.v.every(i => i >= 0)), textures };
  }
  root.N64Model = { read, geoTree };
})(typeof window !== "undefined" ? window : globalThis);
