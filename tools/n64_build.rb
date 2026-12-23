#!/usr/bin/env ruby
# frozen_string_literal: true

# ROM Studio (N64): rebuild a hack from a downloaded project, byte for byte what the browser builds.
#
#   ruby tools/n64_build.rb build  path/to/config.json   # reads profile.json + original.z64 next to it
#   ruby tools/n64_build.rb colors rom.z64 profile.json  # the ROM's colour slots as JSON (a starting config "state")
#
# Stdlib only. Mirrors n64/lib/rom.js. Accepts .z64, .v64 and .n64 dumps; always writes .z64 (big-endian).
require "json"

module N64Studio
  ORDERS = { "80371240" => "z64", "37804012" => "v64", "40123780" => "n64" }.freeze
  module_function

  def normalize(bytes)
    case ORDERS[bytes[0, 4].unpack1("H*")]
    when "z64" then bytes.b
    when "v64" then bytes.unpack("v*").pack("n*")
    when "n64" then bytes.unpack("V*").pack("N*")
    else raise "not an N64 ROM (.z64, .v64 or .n64)"
    end
  end

  def matches?(p, rom)
    rom.bytesize == p["rom"]["size"] && (p["rom"]["check"] || []).all? { |off, h| rom[off, h.length / 2] == [h].pack("H*") }
  end

  def mio0(r, at)
    raise format("no MIO0 data at 0x%x", at) unless r[at, 4] == "MIO0"

    size, comp, raw = r[at + 4, 12].unpack("N3")
    comp += at
    raw += at
    bits = at + 16
    out = "\0".b * size
    n = 0
    word = 0
    left = 0
    while n < size
      if left.zero?
        word = r[bits, 4].unpack1("N")
        bits += 4
        left = 32
      end
      left -= 1
      if word[left] == 1
        out.setbyte(n, r.getbyte(raw))
        n += 1
        raw += 1
      else
        v = r[comp, 2].unpack1("n")
        comp += 2
        from = n - (v & 0xFFF) - 1
        ((v >> 12) + 3).times do |k|
          break if n >= size

          out.setbyte(n, out.getbyte(from + k))
          n += 1
        end
      end
    end
    out
  end

  # CIC-6102 boot checksum over 0x1000...0x101000
  def crc(rom)
    m = 0xFFFFFFFF
    t1 = t2 = t3 = t4 = t5 = t6 = 0xF8CA4DDC
    rom[0x1000, 0x100000].unpack("N*").each do |d|
      t4 = (t4 + 1) & m if ((t6 + d) & m) < t6
      t6 = (t6 + d) & m
      t3 ^= d
      s = d & 31
      r = s.zero? ? d : ((d << s) | (d >> (32 - s))) & m
      t5 = (t5 + r) & m
      t2 = t2 > d ? t2 ^ r : t2 ^ t6 ^ d
      t1 = (t1 + (t5 ^ d)) & m
    end
    [(t6 ^ t4 ^ t3) & m, (t5 ^ t2 ^ t1) & m]
  end

  def segments(p, rom) = p["segments"].to_h { |s| [s["id"], mio0(rom, s["mio0"])] }

  def slot_colors(segs, c)
    d = segs[c["seg"]]
    { "main" => d[c["at"] + 8, 3].unpack1("H*").upcase, "shade" => d[c["at"], 3].unpack1("H*").upcase }
  end

  # Lights1: shade RGB at +0 and +4, main RGB at +8 and +12
  def write_slot(d, c, v)
    { "shade" => [0, 4], "main" => [8, 12] }.each do |k, offs|
      next unless v[k]

      offs.each { |o| d[c["at"] + o, 3] = [v[k]].pack("H*") }
    end
  end

  # abilities: rewrite instruction immediates ("float": a lui's float top half, rounded; "int": an addiu immediate)
  def f32hi(v) = (([v].pack("g").unpack1("N") + 0x8000) >> 16) & 0xFFFF

  def ability_writes(a, value)
    imm = ->(at, v) { [at + 2, [v].pack("n")] }
    case a["kind"]
    when "choice"
      o = a["options"].find { |x| x["id"] == value } || a["options"].find { |x| x["id"] == a["default"] }
      factor = ->(w) { (w["axis"].nil? ? o["scale"] : o["xyz"][w["axis"]]).to_f }
      (a["floats"] || []).map { |f| imm.(f["at"], f32hi(f["divide"] ? f["base"] / factor.(f) : f["base"] * factor.(f))) } +
        (a["values"] || []).map do |v|
          n = (v["base"] * factor.(v)).round
          [v["at"], (0...v["bytes"]).map { |i| (n >> (8 * (v["bytes"] - 1 - i))) & 255 }.pack("C*")]
        end
    when "number"
      n = value.to_f.round.clamp(a["min"], a["max"])
      (a["ints"] || []).map { |i| imm.(i["at"], n & 0xFFFF) }
    when "toggle" then (a["ints"] || []).map { |i| imm.(i["at"], value ? i["on"] : i["off"]) }
    else []
    end
  end

  # hats: a ready-made hat in place of the cap (see n64/lib/rom.js for the layout; byte-identical)
  def s16(d, o) = d[o, 2].unpack1("s>")

  def part_vertex_offsets(d, seg_no, lists)
    seen = {}
    walk = lambda do |a, depth|
      return if (a >> 24) != seg_no || depth > 8

      pc = a & 0xFFFFFF
      while pc + 8 <= d.bytesize
        op = d.getbyte(pc)
        w1 = d[pc + 4, 4].unpack1("N")
        return if op == 0xB8

        if op == 0x06
          walk.(w1, depth + 1)
          return if d.getbyte(pc + 1) == 1
        elsif op == 0x04 && (w1 >> 24) == seg_no
          ((d.getbyte(pc + 1) >> 4) + 1).times { |i| seen[(w1 & 0xFFFFFF) + 16 * i] = true }
        end
        pc += 8
      end
    end
    lists.each { |l| walk.(l, 0) }
    seen.keys.sort
  end

  # Size (see n64/lib/rom.js hatSized: same operations, same order)
  def rnd(v) = (v + 0.5).floor.clamp(-32768, 32767)

  def hat_sized(fr, pt, n, k)
    cx, cy = fr["center"]
    ux, uy = fr["up"]
    fx, fy = fr["fwd"]
    ku_lim, kr_lim = fr["keep"]["u"], fr["keep"]["r"]
    dx = pt[0] - cx
    dy = pt[1] - cy
    u = dx * ux + dy * uy
    f = dx * fx + dy * fy
    s = pt[2]
    ku = kr = 1
    if u > ku_lim
      u = ku_lim + (u - ku_lim) * k
      ku = k
    end
    r = Math.sqrt(f * f + s * s)
    rf = rs = 0
    if r > kr_lim
      g = (kr_lim + (r - kr_lim) * k) / r
      rf = f / r
      rs = s / r
      f *= g
      s *= g
      kr = k
    end
    q = [cx + ux * u + fx * f, cy + uy * u + fy * f, s]
    return q unless n

    nu = n[0] * ux + n[1] * uy
    nf = n[0] * fx + n[1] * fy
    ns = n[2]
    nu /= ku
    nr = nf * rf + ns * rs
    dr = nr / kr - nr
    nf += dr * rf
    ns += dr * rs
    m = [ux * nu + fx * nf, uy * nu + fy * nf, ns]
    len = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2])
    [q, len.positive? ? m.map { |x| x / len } : [0, 0, 0]]
  end

  def sized_verts(fr, bytes, k)
    return bytes if k == 1

    out = bytes.dup
    (0...out.bytesize / 16).each do |i|
      o = 16 * i
      x, y, z = out[o, 6].unpack("s>3")
      n = out[o + 12, 3].unpack("c3")
      q, nn = hat_sized(fr, [x, y, z], n, k)
      out[o, 6] = q.map { |v| rnd(v) }.pack("s>3")
      out[o + 12, 3] = nn.map { |v| (v * 127 + 0.5).floor.clamp(-127, 127) }.pack("c3")
    end
    out
  end

  def clean_size(p, k)
    z = (p["hat"] || {})["size"]
    k = k.to_f
    z && k != 0 && k != 1 && k >= z["min"] && k <= z["max"] ? k : 1
  end

  def hat_style(p, id) = (p["hats"] || []).find { |h| h["id"] == id }
  def clean_hat(p, id) = p["hat"] && hat_style(p, id) ? id : ""

  def apply_hat(p, d, id, size)
    h, style = p["hat"], hat_style(p, id)
    return d unless h && style

    k = clean_size(p, size)
    seg_no = p["segments"].find { |s| s["id"] == h["seg"] }["seg"]
    base = seg_no * 0x1000000
    axis, max = h["fold"]["axis"], h["fold"]["max"]
    part_vertex_offsets(d, seg_no, h["caps"]).each { |o| d[o + 2 * axis, 2] = [max].pack("s>") if s16(d, o + 2 * axis) > max }
    w = ->(a, b) { [a, b].pack("N2") }
    fin = w.(0xB8000000, 0)
    call = ->(a) { w.(0x06000000, a) }
    light = ->(slot) { w.(0x03860010, base + slot + 8) + w.(0x03880010, base + slot) }
    room = h["spare"].map(&:dup)
    out = d.b
    add = lambda do |bytes|
      r = room.find { |from, to| to - from >= bytes.bytesize } or raise "The #{style['label']} doesn't fit."
      a = r[0]
      out[a, bytes.bytesize] = bytes
      r[0] += (bytes.bytesize + 7) & ~7
      base + a
    end
    list_bytes = lambda do |a|
      e = a & 0xFFFFFF
      e += 8 until d.getbyte(e) == 0xB8
      d[a & 0xFFFFFF..e + 7]
    end
    copies = h["caps"].map { |a| add.(list_bytes.(a)) }
    list = +"".b
    tris = []
    style["batches"].each do |b|
      vb = sized_verts(h["frame"], [b["v"]].pack("H*"), k)
      v = add.(vb)
      n = b["v"].size / 32
      pt = ->(i) { vb[16 * i, 6].unpack("s>3") }
      b["t"].each_slice(3) { |x, y, z| tris << [pt.(x), pt.(y), pt.(z)] }
      list << w.(0x04000000 | ((n - 1) << 20) | (n * 16), v)
      b["t"].each_slice(3) { |x, y, z| list << w.(0xBF000000, (x * 10 << 16) | (y * 10 << 8) | z * 10) }
    end
    hat_list = add.(list + fin)
    runs = copies.map { |c| add.(light.(h["lights"]["under"]) + call.(c) + light.(h["lights"]["hat"]) + call.(hat_list) + fin) }
    h["caps"].each_with_index { |a, i| out[a & 0xFFFFFF, 16] = call.(runs[i]) + fin }
    if style["emblem"]
      spot = k == 1 ? style["emblem"] : hat_sized(h["frame"], style["emblem"], nil, k)
      move_emblems(p, out, seg_no, on_surface(h, tris, spot))
      (h["emblems"] || []).each do |a|
        c = add.(list_bytes.(a))
        out[a & 0xFFFFFF, 32] = light.(h["lights"]["hat"]) + call.(c) + fin
      end
    else
      (h["emblems"] || []).each { |a| out[a & 0xFFFFFF, 8] = fin }
    end
    out
  end

  def vsub(a, b) = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  def vdot(a, b) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  def vcross(a, b) = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

  def on_surface(h, tris, spot)
    n = [h["frame"]["fwd"][0], h["frame"]["fwd"][1], 0]
    o = [spot[0] - n[0] * 300, spot[1] - n[1] * 300, spot[2]]
    best = -1
    tris.each do |a, b, c|
      e1 = vsub(b, a)
      e2 = vsub(c, a)
      pv = vcross(n, e2)
      det = vdot(e1, pv)
      next if det.abs < 1e-9

      tv = vsub(o, a)
      u = vdot(tv, pv) / det
      next if u.negative? || u > 1

      q = vcross(tv, e1)
      v = vdot(n, q) / det
      next if v.negative? || u + v > 1

      t = vdot(e2, q) / det
      best = t if t > best
    end
    best.negative? ? spot : [o[0] + n[0] * best, o[1] + n[1] * best, o[2]]
  end

  def move_emblems(p, d, seg_no, spot)
    h = p["hat"]
    n = [h["frame"]["fwd"][0], h["frame"]["fwd"][1], 0]
    (h["emblems"] || []).each do |list|
      offs = part_vertex_offsets(d, seg_no, [list])
      next if offs.empty?

      ps = offs.map { |o| d[o, 6].unpack("s>3") }
      ns = offs.map { |o| d[o + 12, 3].unpack("c3") }
      c = (0..2).map { |i| ps.reduce(0) { |t, pt| t + pt[i] } / ps.size.to_f }
      n0 = (0..2).map { |i| ns.reduce(0) { |t, nn| t + nn[i] } }
      l0 = Math.sqrt(vdot(n0, n0))
      n0 = n0.map { |x| x / l0 }
      ax = vcross(n0, n)
      sn = Math.sqrt(vdot(ax, ax))
      cs = vdot(n0, n)
      kk = sn.positive? ? ax.map { |x| x / sn } : [0, 0, 0]
      turn = lambda do |v|
        kv = vdot(kk, v)
        x = vcross(kk, v)
        (0..2).map { |i| v[i] * cs + x[i] * sn + kk[i] * kv * (1 - cs) }
      end
      base = (0..2).map { |i| spot[i] + n[i] * h["emblemLift"] }
      offs.each_with_index do |o, j|
        t = turn.(vsub(ps[j], c))
        hh = vdot(t, n)
        q = (0..2).map { |i| t[i] - n[i] * hh }
        d[o, 6] = (0..2).map { |i| rnd(base[i] + q[i]) }.pack("s>3")
        d[o + 12, 3] = n.map { |x| (x * 127 + 0.5).floor.clamp(-127, 127) }.pack("c3")
      end
    end
  end

  def hat_points(p, rom, out, id, size)
    h, style = p["hat"], hat_style(p, id)
    return unless h && style

    k = clean_size(p, size)
    x, y, z = (k == 1 ? style["wings"] : hat_sized(h["frame"], style["wings"], nil, k)).map { |v| rnd(v) }
    (h["wings"] || []).each do |o|
      out[o, 6] = [x, y, s16(rom, o + 4).negative? ? -z : z].pack("s>3")
    end
  end

  def build(p, rom, state)
    colors = state["colors"] || {}
    texs = state["textures"] || {}
    hat = clean_hat(p, state["hat"])
    size = clean_size(p, state["hatSize"])
    touched = (p["colors"].select { |c| colors[c["id"]] } + (p["textures"] || []).select { |t| texs[t["id"]] } +
               (hat.empty? ? [] : [p["hat"]])).map { |c| c["seg"] }.uniq
    out = rom.b.dup
    unless touched.empty?
      segs = segments(p, rom)
      out << ("\0".b * (p["rom"]["grow_to"] - out.bytesize))
      p["segments"].each do |s|
        next unless touched.include?(s["id"])

        d = segs[s["id"]].dup
        p["colors"].each { |c| write_slot(d, c, colors[c["id"]]) if c["seg"] == s["id"] && colors[c["id"]] }
        (p["textures"] || []).each { |t| d[t["at"], t["w"] * t["h"] * 2] = [texs[t["id"]]].pack("H*") if t["seg"] == s["id"] && texs[t["id"]] }
        d = apply_hat(p, d, hat, size) if !hat.empty? && p["hat"]["seg"] == s["id"]
        raise "#{s['label']} doesn't fit in the grown ROM." if s["to"] + d.bytesize > out.bytesize

        out[s["to"], d.bytesize] = d
        out[s["load"], 12] = [0x17, 0x0C, 0x00, s["seg"], s["to"], s["to"] + d.bytesize].pack("C4N2")
      end
    end
    abil = state["abilities"] || {}
    (p["abilities"] || []).each do |a|
      v = abil[a["id"]]
      next if v.nil? || v == a["default"]

      ability_writes(a, v).each { |at, bytes| out[at, bytes.bytesize] = bytes }
    end
    hat_points(p, rom, out, hat, size)
    out[0x10, 8] = crc(out).pack("N2")
    out
  end
end

if $PROGRAM_NAME == __FILE__
  cmd, *args = ARGV
  case cmd
  when "build"
    cfg_path = args[0] or abort "usage: n64_build.rb build config.json"
    dir = File.dirname(cfg_path)
    cfg = JSON.parse(File.read(cfg_path))
    profile = JSON.parse(File.read(File.join(dir, cfg["profile"] || "profile.json")))
    rom = N64Studio.normalize(File.binread(File.join(dir, cfg["original"])))
    abort "#{cfg['original']} isn't the ROM this profile is for" unless N64Studio.matches?(profile, rom)
    out = N64Studio.build(profile, rom, cfg["state"] || {})
    File.binwrite(File.join(dir, cfg["output"]), out)
    puts "wrote #{File.join(dir, cfg['output'])} (#{out.bytesize} bytes)"
  when "colors"
    rom_path, profile_path = args
    abort "usage: n64_build.rb colors rom.z64 profile.json" unless profile_path
    profile = JSON.parse(File.read(profile_path))
    rom = N64Studio.normalize(File.binread(rom_path))
    abort "that ROM isn't the one this profile is for" unless N64Studio.matches?(profile, rom)
    segs = N64Studio.segments(profile, rom)
    puts JSON.pretty_generate({ "colors" => profile["colors"].to_h { |c| [c["id"], N64Studio.slot_colors(segs, c)] } })
  else
    abort "usage: n64_build.rb build config.json | colors rom.z64 profile.json"
  end
end
