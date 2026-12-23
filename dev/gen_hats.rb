# Generates the ready-made hats for Super Mario 64 (n64/profiles/sm64_hats.js).
#
#   ruby dev/gen_hats.rb > n64/profiles/sm64_hats.js
#
# Each hat is built from simple shapes in a "hat frame" that sits on Mario's head: u points up out of the head
# opening (tilted forward like his cap), f points forward, s sideways. The output is head-space vertices
# (s16 x, y, z and s8 normals, the F3D Vtx layout) grouped into batches of at most 16 (the vertex buffer size),
# with triangles indexing each batch. The build writes them into Mario's segment; see n64/lib/rom.js (hats).
require "json"

module Hats
  TILT = 26.5 * Math::PI / 180
  CENTER = [117.0, -2.0] # head x, y of the middle of the cap opening
  UP = [Math.cos(TILT), -Math.sin(TILT)]
  FWD = [Math.sin(TILT), Math.cos(TILT)]
  N = 16 # segments around

  def self.to_head(u, f, s)
    [CENTER[0] + UP[0] * u + FWD[0] * f, CENTER[1] + UP[1] * u + FWD[1] * f, s]
  end

  def self.sub(a, b) = a.zip(b).map { |x, y| x - y }
  def self.cross(a, b) = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  def self.dot(a, b) = a.zip(b).sum { |x, y| x * y }
  def self.norm(a)
    l = Math.sqrt(dot(a, a))
    l.zero? ? [0.0, 0.0, 0.0] : a.map { |x| x / l }
  end

  # A surface: rows x columns of hat-frame points (columns wrap around), smooth-shaded on its own.
  # facing: :out / :in (away from / toward the hat's axis), :up / :down; used to orient every triangle.
  class Surface
    attr_reader :pts, :tris

    def initialize(rows, facing)
      @pts = rows.flatten(1)
      cols = rows.first.size
      @tris = []
      (rows.size - 1).times do |i|
        cols.times do |j|
          a, b = i * cols + j, i * cols + (j + 1) % cols
          c, d = a + cols, b + cols
          [[a, b, d], [a, d, c]].each { |t| @tris << orient(t, facing) }
        end
      end
      @tris.reject! { |t| area(t) < 1e-6 }
    end

    def face_normal(t)
      p = t.map { |i| @pts[i] }
      Hats.cross(Hats.sub(p[1], p[0]), Hats.sub(p[2], p[0]))
    end

    def area(t) = Math.sqrt(Hats.dot(face_normal(t), face_normal(t)))

    def orient(t, facing)
      n = face_normal(t)
      mid = t.map { |i| @pts[i] }.transpose.map { |c| c.sum / 3 }
      want = { out: [0, mid[1], mid[2]], in: [0, -mid[1], -mid[2]], up: [1, 0, 0], down: [-1, 0, 0] }.fetch(facing)
      Hats.dot(n, want) < 0 ? [t[0], t[2], t[1]] : t
    end

    def normals
      acc = Array.new(@pts.size) { [0.0, 0.0, 0.0] }
      @tris.each do |t|
        n = face_normal(t)
        t.each { |i| acc[i] = acc[i].zip(n).map(&:sum) }
      end
      acc.map { |n| Hats.norm(n) }
    end
  end

  # A surface of revolution: profile = [[r, u], ...]; shape(u, f, s, angle) may move points afterwards.
  def self.lathe(profile, facing, n: N, phase: 0, &shape)
    rows = profile.map do |r, u|
      n.times.map do |j|
        a = 2 * Math::PI * j / n + phase
        f, s = r * Math.cos(a), r * Math.sin(a)
        shape ? shape.call(u, f, s, a) : [u, f, s]
      end
    end
    Surface.new(rows, facing)
  end

  # A flat ring or disc at height u (r0 inside, r1 outside).
  def self.ring(r0, r1, u, facing, n: N, &shape) = lathe([[r0, u], [r1, u]], facing, n: n, &shape)

  def self.ball(r, at_u, facing = :out, rows: 6, at_f: 0, at_s: 0)
    profile = (0..rows).map { |i| a = Math::PI * i / rows; [r * Math.sin(a), at_u - r * Math.cos(a)] }
    lathe(profile, facing, n: 10) { |u, f, s| [u, f + at_f, s + at_s] }
  end

  # the hat's underside, from its bottom edge in and down to the head, so the hat sits on him (no gap seen from below)
  BAND_R = 110
  BAND_U = -2
  def self.band(r, u, square: nil)
    lathe([[r, u], [BAND_R, BAND_U]], :down) do |uu, f, s, _a|
      s *= SIDE unless square
      if square && uu == u
        m = [f.abs, s.abs].max
        [uu, f * square / m, s * square / m]
      else
        [uu, f, s]
      end
    end
  end

  SIDE = 0.95 # his head is a little narrower than it is long
  HR = 132 # the hat's radius at his head (front to back)
  OVAL = ->(u, f, s, _a) { [u, f, s * SIDE] }
  LEAN = ->(u, f, s, _a) { [u, f + 0.3 * [u - 12, 0].max, s * SIDE] } # stands up straighter than his cap's tilt

  def self.top_hat
    curl = ->(u, f, s, _a) { [u + 22 * (s / 180.0)**2, f, s * SIDE] }
    [band(HR, 6), ring(HR, 180, 6, :down, &curl), ring(HR, 180, 12, :up, &curl), lathe([[180, 6], [180, 12]], :out, &curl),
      lathe([[HR, 12], [HR - 2, 60], [HR + 6, 200]], :out, &LEAN), ring(0, HR + 6, 200, :up, &LEAN)]
  end

  # side wing anchor: [u, f, |s|] and the emblem's spot on the front [u, f] in the hat frame
  ALL = [
    ["tophat", "Top hat", :top_hat, [110, 20, 132], [95, 140]],
].freeze

  def self.batches(surfaces)
    out = []
    surfaces.each do |sf|
      nrm = sf.normals
      cur, map, tris = [], {}, []
      flush = lambda do
        next if tris.empty?
        bytes = cur.map do |i|
          x, y, z = to_head(*sf.pts[i]).map { |v| v.round }
          n = to_head(*nrm[i]).zip(to_head(0, 0, 0)).map { |a, b| ((a - b) * 127).round.clamp(-127, 127) }
          [x, y, z, 0, 0, 0].pack("s>6") + n.pack("c3") + "\xFF".b
        end
        out << { "v" => bytes.join.unpack1("H*"), "t" => tris.flatten }
        cur, map, tris = [], {}, []
      end
      sf.tris.each do |t|
        flush.call if (t - map.keys).size + cur.size > 16
        t.each { |i| map[i] ||= (cur << i; cur.size - 1) }
        tris << t.map { |i| map[i] }
      end
      flush.call
    end
    out
  end

  def self.all
    ALL.map do |id, label, maker, (wu, wf, ws), (eu, ef)|
      { "id" => id, "label" => label, "wings" => to_head(wu, wf, ws).map(&:round), "emblem" => to_head(eu, ef, 0).map(&:round), "batches" => batches(send(maker)) }
    end
  end
end

if $PROGRAM_NAME == __FILE__
  hats = Hats.all
  hats.each do |h| # the spare room in Mario's segment is 0x3000 bytes; the cap and emblem list copies and two short lists take under 0x2C0
    bytes = h["batches"].sum { |b| ((b["v"].size / 2 + 7) & ~7) + 8 + 8 * b["t"].size / 3 } + 8
    abort "#{h['id']} is too big (#{bytes} bytes of hat)" if bytes > 0x3000 - 0x2C0
    warn "#{h['id']}: #{bytes} bytes"
  end
  puts "// Generated by dev/gen_hats.rb; don't edit by hand."
  puts "// The hat frame (profile.hat.frame): #{JSON.generate({ center: Hats::CENTER, up: Hats::UP, fwd: Hats::FWD })}"
  puts "// Ready-made hats for Super Mario 64: head-space vertices (F3D Vtx, hex) in batches of up to 16, triangles per batch."
  puts "(window.N64_PROFILES.find(p => p.id === \"sm64\") || {}).hats = #{JSON.generate(hats)};"
end
