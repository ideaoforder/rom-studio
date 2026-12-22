// Draws a model from N64Model.read() on a 2D canvas: a small software rasterizer (z-buffer, Gouraud shading),
// lit the way the N64 lights it: each vertex = its ambient ("shadow") colour + its light ("main") colour × N·L.
// Textured triangles blend the texture over that shade by the texture's alpha (G_CC_BLENDRGBFADEA), so Mario's
// eyes, buttons and cap emblem come out as in the game. No DOM beyond the canvas you pass in.
(function (root) {
  const L = (() => { const v = [-0.35, 0.55, 0.76], n = Math.hypot(...v); return v.map(x => x / n); })(); // light, view space

  // colors(slotId, "shade" | "main") -> [r,g,b]; a vertex's amb/dif is a colour slot id, or raw RGB from the ROM
  // view: {yaw, pitch} in radians. opts.scale: [x, y, z] applied around his feet (Size and Shape), drawn at a fixed
  // scale (normal Mario fills ~56% of the height) so changes show; opts.marker: a dashed line at normal height;
  // opts.bounds: frame by another model's bounds (the unchanged one), so reshaping a part doesn't move the camera.
  function draw(canvas, model, colors, view, opts = {}) {
    const W = canvas.width, H = canvas.height, ctx = canvas.getContext("2d"), img = ctx.createImageData(W, H), px = img.data;
    const zb = new Float32Array(W * H).fill(-Infinity);
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const rot = ([x, y, z]) => { const x1 = x * cy + z * sy, z1 = -x * sy + z * cy; return [x1, y * cp - z1 * sp, y * sp + z1 * cp]; };

    const b = opts.bounds || model.bounds || (model.bounds = (() => {
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (const v of model.verts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], v.p[i]); hi[i] = Math.max(hi[i], v.p[i]); }
      return { lo, hi, c: [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2], h: hi[1] - lo[1] };
    })());
    const k = opts.scale || [1, 1, 1], z = opts.zoom;
    // zoom: {factor, at} enlarges and centres the point `at` of his (scaled) height, e.g. his head
    const s = Math.min(H * 0.56 / b.h, W * 0.5 / b.h) * (z ? z.factor : 1), ground = z ? H * 0.55 + b.h * k[1] * z.at * s : H * 0.9;

    const memo = new Map(), col = (ref, role) => { const k = role + ref; if (!memo.has(k)) memo.set(k, typeof ref === "string" ? colors(ref, role) : ref); return memo.get(k); };
    const P = model.verts.map(v => {
      const q = rot([(v.p[0] - b.c[0]) * k[0], (v.p[1] - b.c[1]) * k[1], (v.p[2] - b.c[2]) * k[2]]);
      const n0 = [v.n[0] / k[0], v.n[1] / k[1], v.n[2] / k[2]], nl = Math.hypot(...n0) || 1, n = rot(n0.map(x => x / nl));
      const d = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]), a = col(v.amb, "shade"), f = col(v.dif, "main");
      return { x: W / 2 + q[0] * s, y: ground - q[1] * s, z: q[2], c: [0, 1, 2].map(i => Math.min(255, a[i] + f[i] * d)), uv: v.uv, n };
    });

    for (const t of model.tris) {
      const [A, B, C] = t.v.map(i => P[i]);
      const area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
      if (area >= 0 && !t.twoSided) continue; // back face (screen y points down, so front faces are clockwise here)
      if (area === 0) continue;
      const tex = t.tex >= 0 ? model.textures[t.tex] : null, how = tex ? t.how : null;
      // env mapping: the texture coordinate comes from the view-space normal, as the RSP's texture generation does
      const uvA = how === "env" ? [(A.n[0] * .5 + .5) * tex.w, (-A.n[1] * .5 + .5) * tex.h] : A.uv;
      const uvB = how === "env" ? [(B.n[0] * .5 + .5) * tex.w, (-B.n[1] * .5 + .5) * tex.h] : B.uv;
      const uvC = how === "env" ? [(C.n[0] * .5 + .5) * tex.w, (-C.n[1] * .5 + .5) * tex.h] : C.uv;
      const x0 = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x))), x1 = Math.min(W - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
      const y0 = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y))), y1 = Math.min(H - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const X = x + 0.5, Y = y + 0.5;
        const w0 = ((B.x - X) * (C.y - Y) - (C.x - X) * (B.y - Y)) / area, w1 = ((C.x - X) * (A.y - Y) - (A.x - X) * (C.y - Y)) / area, w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * A.z + w1 * B.z + w2 * C.z, k = y * W + x; if (z <= zb[k]) continue;
        let r = w0 * A.c[0] + w1 * B.c[0] + w2 * C.c[0], g = w0 * A.c[1] + w1 * B.c[1] + w2 * C.c[1], bl = w0 * A.c[2] + w1 * B.c[2] + w2 * C.c[2];
        if (tex) {
          const fu = w0 * uvA[0] + w1 * uvB[0] + w2 * uvC[0], fv = w0 * uvA[1] + w1 * uvB[1] + w2 * uvC[1];
          const u = how === "env" ? ((Math.floor(fu) % tex.w) + tex.w) % tex.w : Math.min(tex.w - 1, Math.max(0, Math.floor(fu)));
          const v = how === "env" ? ((Math.floor(fv) % tex.h) + tex.h) % tex.h : Math.min(tex.h - 1, Math.max(0, Math.floor(fv)));
          if (how === "env") { // bilinear, as the N64 filters it; the shine is a blurry reflection, so it matters here
            const x0 = fu - .5, y0 = fv - .5, ix = Math.floor(x0), iy = Math.floor(y0), fx = x0 - ix, fy = y0 - iy;
            const at = (a, b) => ((((b % tex.h) + tex.h) % tex.h) * tex.w + (((a % tex.w) + tex.w) % tex.w)) * 4;
            const p00 = at(ix, iy), p10 = at(ix + 1, iy), p01 = at(ix, iy + 1), p11 = at(ix + 1, iy + 1);
            const mix = c => (tex.px[p00 + c] * (1 - fx) + tex.px[p10 + c] * fx) * (1 - fy) + (tex.px[p01 + c] * (1 - fx) + tex.px[p11 + c] * fx) * fy;
            r = mix(0); g = mix(1); bl = mix(2); zb[k] = z;
            px[k * 4] = r; px[k * 4 + 1] = g; px[k * 4 + 2] = bl; px[k * 4 + 3] = 255; continue;
          }
          const o = (v * tex.w + u) * 4, al = tex.px[o + 3] / 255;
          if (how === "blend") { r += (tex.px[o] - r) * al; g += (tex.px[o + 1] - g) * al; bl += (tex.px[o + 2] - bl) * al; }
          else { if (how === "decal" && al < .5) continue; r = tex.px[o]; g = tex.px[o + 1]; bl = tex.px[o + 2]; }
        }
        zb[k] = z;
        px[k * 4] = r; px[k * 4 + 1] = g; px[k * 4 + 2] = bl; px[k * 4 + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (opts.marker) { // where the top of a normal-sized Mario would be
      const y = Math.round(ground - b.h * s * Math.cos(view.pitch)) + 0.5, d = Math.max(1, Math.round(W / 300));
      ctx.save(); ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = d; ctx.setLineDash([6 * d, 5 * d]);
      ctx.beginPath(); ctx.moveTo(W * 0.12, y); ctx.lineTo(W * 0.88, y); ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.7)"; ctx.font = `${11 * d}px system-ui, sans-serif`; ctx.fillText(opts.marker, W * 0.12, y - 5 * d);
      ctx.restore();
    }
  }
  root.N64Render = { draw };
})(typeof window !== "undefined" ? window : globalThis);
