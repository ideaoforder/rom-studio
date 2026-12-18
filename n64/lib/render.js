// Draws a model from N64Model.read() on a 2D canvas: a small software rasterizer (z-buffer, Gouraud shading),
// lit the way the N64 lights it: each vertex = its ambient ("shadow") colour + its light ("main") colour × N·L.
// Textured triangles blend the texture over that shade by the texture's alpha (G_CC_BLENDRGBFADEA), so Mario's
// eyes, buttons and cap emblem come out as in the game. No DOM beyond the canvas you pass in.
(function (root) {
  const L = (() => { const v = [-0.35, 0.55, 0.76], n = Math.hypot(...v); return v.map(x => x / n); })(); // light, view space

  // colors(slotId, "shade" | "main") -> [r,g,b]; a vertex's amb/dif is a colour slot id, or raw RGB from the ROM
  // view: {yaw, pitch} in radians
  function draw(canvas, model, colors, view) {
    const W = canvas.width, H = canvas.height, ctx = canvas.getContext("2d"), img = ctx.createImageData(W, H), px = img.data;
    const zb = new Float32Array(W * H).fill(-Infinity);
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const rot = ([x, y, z]) => { const x1 = x * cy + z * sy, z1 = -x * sy + z * cy; return [x1, y * cp - z1 * sp, y * sp + z1 * cp]; };

    // fit: the model's bounding sphere fills the canvas at any angle
    const b = model.bounds || (model.bounds = (() => {
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (const v of model.verts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], v.p[i]); hi[i] = Math.max(hi[i], v.p[i]); }
      const c = lo.map((l, i) => (l + hi[i]) / 2); let r = 0;
      for (const v of model.verts) r = Math.max(r, Math.hypot(v.p[0] - c[0], v.p[1] - c[1], v.p[2] - c[2]));
      return { c, r };
    })());
    const s = Math.min(W, H) / (2 * b.r) * 0.98;

    const memo = new Map(), col = (ref, role) => { const k = role + ref; if (!memo.has(k)) memo.set(k, typeof ref === "string" ? colors(ref, role) : ref); return memo.get(k); };
    const P = model.verts.map(v => {
      const q = rot([v.p[0] - b.c[0], v.p[1] - b.c[1], v.p[2] - b.c[2]]), n = rot(v.n);
      const d = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]), a = col(v.amb, "shade"), f = col(v.dif, "main");
      return { x: W / 2 + q[0] * s, y: H / 2 - q[1] * s, z: q[2], c: [0, 1, 2].map(i => Math.min(255, a[i] + f[i] * d)), uv: v.uv };
    });

    for (const t of model.tris) {
      const [A, B, C] = t.v.map(i => P[i]);
      const area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
      if (area >= 0) continue; // back face (screen y points down, so front faces are clockwise here)
      const tex = t.tex >= 0 ? model.textures[t.tex] : null;
      const x0 = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x))), x1 = Math.min(W - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
      const y0 = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y))), y1 = Math.min(H - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const X = x + 0.5, Y = y + 0.5;
        const w0 = ((B.x - X) * (C.y - Y) - (C.x - X) * (B.y - Y)) / area, w1 = ((C.x - X) * (A.y - Y) - (A.x - X) * (C.y - Y)) / area, w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * A.z + w1 * B.z + w2 * C.z, k = y * W + x; if (z <= zb[k]) continue; zb[k] = z;
        let r = w0 * A.c[0] + w1 * B.c[0] + w2 * C.c[0], g = w0 * A.c[1] + w1 * B.c[1] + w2 * C.c[1], bl = w0 * A.c[2] + w1 * B.c[2] + w2 * C.c[2];
        if (tex) {
          const u = Math.min(tex.w - 1, Math.max(0, Math.floor(w0 * A.uv[0] + w1 * B.uv[0] + w2 * C.uv[0])));
          const v = Math.min(tex.h - 1, Math.max(0, Math.floor(w0 * A.uv[1] + w1 * B.uv[1] + w2 * C.uv[1])));
          const o = (v * tex.w + u) * 4, al = tex.px[o + 3] / 255;
          r += (tex.px[o] - r) * al; g += (tex.px[o + 1] - g) * al; bl += (tex.px[o + 2] - bl) * al;
        }
        px[k * 4] = r; px[k * 4 + 1] = g; px[k * 4 + 2] = bl; px[k * 4 + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  root.N64Render = { draw };
})(typeof window !== "undefined" ? window : globalThis);
