// Super Mario 64 (USA). Offsets checked against the n64decomp/sm64 decompilation (actors/mario/model.inc.c: the six
// gdSPDefLights1 groups are the first 0x90 bytes of segment 4) and by booting edited builds. Holds offsets only.
window.N64_PROFILES.push({
  format: "n64-profile/1", id: "sm64", game: "Super Mario 64 (USA)",
  rom: {
    size: 0x800000, grow_to: 0x1000000,
    check: [
      [0x10, "635A2BFF8B022326"],                    // boot checksum of the clean ROM
      [0x20, "5355504552204D4152494F203634"],         // "SUPER MARIO 64"
      [0x2ABCA0, "180C000400114750001279B0"],         // the level script's LOAD_MIO0 of segment 4
    ],
  },
  // MIO0 data a profile edits; `load` = the 12-byte level script command that loads it, `to` = where the raw copy goes
  segments: [{ id: "mario", label: "Mario's model", mio0: 0x114750, seg: 4, load: 0x2ABCA0, to: 0x800000 }],
  colors: [
    { id: "cap", label: "Cap & shirt", seg: "mario", at: 0x18 },
    { id: "overalls", label: "Overalls", seg: "mario", at: 0x00 },
    { id: "gloves", label: "Gloves", seg: "mario", at: 0x30 },
    { id: "shoes", label: "Shoes", seg: "mario", at: 0x48 },
    { id: "skin", label: "Skin", seg: "mario", at: 0x60 },
    { id: "hair", label: "Hair & moustache", seg: "mario", at: 0x78 },
  ],
  // RGBA16 pictures in a segment (5 bits each of red, green, blue, then 1 bit: drawn or see-through).
  // See-through pixels show the colour of the part underneath (the cap behind the emblem, the skin around the eyes).
  textures: [
    { id: "emblem", label: "Cap emblem", seg: "mario", at: 0x1890, w: 32, h: 32 },
    { id: "eyes", label: "Eyes", seg: "mario", at: 0x3090, w: 32, h: 32 },
    { id: "eyes_half", label: "Eyes (blinking)", seg: "mario", at: 0x3890, w: 32, h: 32 },
    { id: "eyes_shut", label: "Eyes (shut)", seg: "mario", at: 0x4090, w: 32, h: 32 },
    { id: "eyes_dead", label: "Eyes (knocked out)", seg: "mario", at: 0x7890, w: 32, h: 32 },
    { id: "moustache", label: "Moustache", seg: "mario", at: 0x2890, w: 32, h: 32 },
    { id: "sideburns", label: "Sideburns", seg: "mario", at: 0x2090, w: 32, h: 32 },
    { id: "buttons", label: "Buttons", seg: "mario", at: 0x1090, w: 32, h: 32 },
    // power-ups; `mode` = the preview to show while painting it
    { id: "wing", label: "Wing cap: wing", seg: "mario", at: 0x8090, w: 32, h: 64, mode: "wing" },
    { id: "wing_tip", label: "Wing cap: wing tip", seg: "mario", at: 0x9090, w: 32, h: 64, mode: "wing" },
    { id: "metal", label: "Metal cap: shine", seg: "mario", at: 0x0090, w: 64, h: 32, mode: "metal" },
  ],
  // Abilities: changes to the game's code (the main code segment: ROM 0x1000 = RAM 0x80246000). `at` = ROM offset of
  // an instruction whose low 16 bits get rewritten: "float" = a `lui` loading a float constant's top half (base × the
  // option's scale, or ÷ with `divide`); "int" = an `addiu`/`li` immediate. Each was measured in the running game
  // (dev/test_sm64.py, through dev/n64harness). Jump with A held: normal 242 units / 21 frames in the air, Higher 291 / 24,
  // Super high 371 / 27; Floaty 315 / 28, Moon 462 / 42. Top running speed after 2 s: 32.3, Fast 40.3, Super fast 48.2.
  abilities: [
    { id: "jump", label: "Jump height", kind: "choice", default: "normal",
      options: [{ id: "normal", label: "Normal", scale: 1 }, { id: "higher", label: "Higher", scale: 1.1, hint: "about a fifth higher" }, { id: "super", label: "Super high", scale: 1.25, hint: "about half again as high" }],
      // set_mario_action_airborne: jump 42, double jump 52, triple jump 69, backflip / wall kick / side flip 62
      floats: [{ at: 0xD734, base: 42 }, { at: 0xD610, base: 52 }, { at: 0xD678, base: 69 }, { at: 0xD660, base: 62 }, { at: 0xD764, base: 62 }, { at: 0xD7B4, base: 62 }] },
    { id: "gravity", label: "Falling", kind: "choice", default: "normal",
      options: [{ id: "normal", label: "Normal", scale: 1 }, { id: "floaty", label: "Floaty", scale: 0.75, hint: "slower falls, longer jumps" }, { id: "moon", label: "Moon", scale: 0.5, hint: "very floaty, very high" }],
      floats: [{ at: 0x1199C, base: 4 }] }, // apply_gravity, the usual case: vel[1] -= 4.0
    { id: "speed", label: "Running", kind: "choice", default: "normal",
      options: [{ id: "normal", label: "Normal", scale: 1 }, { id: "fast", label: "Fast", scale: 1.25, hint: "a quarter faster" }, { id: "super", label: "Super fast", scale: 1.5, hint: "half again as fast" }],
      // update_walking_speed: top speed 32, the 48 limit, and the 43 in "speed += 1.1 - speed / 43" (without it, speeding
      // up stalls near 47); update_mario_joystick_inputs: stick / 2.0 (the stick alone tops out at 32)
      floats: [{ at: 0x20280, base: 32 }, { at: 0x203CC, base: 48 }, { at: 0x203E8, base: 48 }, { at: 0x20364, base: 43 }, { at: 0xE9AC, base: 2, divide: true }] },
    { id: "size", label: "Size", kind: "choice", default: "normal",
      options: [{ id: "tiny", label: "Tiny", scale: 0.5, hint: "looks and hitbox" }, { id: "small", label: "Small", scale: 0.75, hint: "looks and hitbox" }, { id: "normal", label: "Normal", scale: 1 }, { id: "big", label: "Big", scale: 1.25, hint: "may poke through low ceilings" }],
      // how he looks: mario_geo's GEO_SCALE (16384 = 0.25) and his shadow (GEO_SHADOW size 100), raw in geo segment 0x17;
      // how big he is: bhvMario's SET_HITBOX(37, 160), the hitbox height set every frame (160, 100 crouching), and the
      // wall checks (height, radius) when walking (30, 24 / 60, 50) and in the air (150, 50 / 30, 50).
      // The ceiling checks (160) stay: bigger ones could leave Big Mario stuck where he can't stand up.
      values: [{ at: 0x12A794, base: 16384, bytes: 4 }, { at: 0x12A78A, base: 100, bytes: 2 }, { at: 0x21CCD4, base: 37, bytes: 2 }, { at: 0x21CCD6, base: 160, bytes: 2 }],
      floats: [{ at: 0xF6EC, base: 160 }, { at: 0xF6D4, base: 100 },
        { at: 0x10B1C, base: 30 }, { at: 0x10B24, base: 24 }, { at: 0x10B30, base: 60 }, { at: 0x10B38, base: 50 },
        { at: 0x110D4, base: 150 }, { at: 0x110DC, base: 50 }, { at: 0x110E8, base: 30 }, { at: 0x110F0, base: 50 }] },
    { id: "shape", label: "Shape", kind: "choice", default: "normal",
      options: [{ id: "normal", label: "Normal", xyz: [1, 1, 1] }, { id: "tall", label: "Tall", xyz: [0.9, 1.15, 0.9] }, { id: "verytall", label: "Very tall", xyz: [0.75, 1.35, 0.75] },
        { id: "bigwide", label: "Big & wide", xyz: [1.3, 1.1, 1.3] }, { id: "wide", label: "Short & wide", xyz: [1.25, 0.8, 1.25] }, { id: "skinny", label: "Skinny", xyz: [0.7, 1, 0.7] }],
      hint: "only how he looks",
      // squish_mario_model puts his scale back to (1, 1, 1) every frame he isn't squished: here, (x, y, z) of the shape.
      // Only how he looks; getting squashed by a Thwomp still plays, then he springs back to this shape.
      floats: [{ at: 0xE5BC, base: 1, axis: 0 }, { at: 0xE5C0, base: 1, axis: 1 }, { at: 0xE5C8, base: 1, axis: 2 }] },
    { id: "lives", label: "Lives at the start", kind: "number", default: 4, min: 1, max: 99,
      ints: [{ at: 0x10018 }] }, // init_mario_from_save_file: numLives = 4
    { id: "endless", label: "Never run out of lives", kind: "toggle", default: false,
      ints: [{ at: 0x14CA4, on: 0, off: 0xFFFF }, { at: 0x14D34, on: 0, off: 0xFFFF }, { at: 0x14DC0, on: 0, off: 0xFFFF }, { at: 0x14F78, on: 0, off: 0xFFFF }] }, // the four numLives-- (addiu -1 -> +0)
    // update_mario_health (0x802540xx): the four ways health goes down become "- 0": poison gas (-4), deep or icy water
    // (-1, -3) and getting hurt (-0x40 per hurtCounter tick: enemies, fire, lava, falls). He's still knocked back, and
    // bottomless pits and quicksand still count.
    { id: "invincible", label: "Invincible", kind: "toggle", default: false, hint: "never loses health (pits and quicksand still count)",
      ints: [{ at: 0xF0EC, on: 0, off: 0xFFFC }, { at: 0xF1A4, on: 0, off: 3 }, { at: 0xF1A8, on: 0, off: 1 }, { at: 0xF204, on: 0, off: 0xFFC0 }] },
    // take_damage_and_knock_back (0x8024D998): after the hit's damage and sound, instead of the knockback action
    // (drop_and_set_mario_action(m, determine_knockback_action(..), damage)): m->invincTimer = 30 (he blinks for a
    // second, as after a knockback) and return FALSE, so he keeps doing what he was doing. The big-knockback push
    // (forwardVel = 40) goes too. Fire, electric shocks and lava still bounce him (they're other interactions).
    { id: "noknockback", label: "No knockback", kind: "toggle", default: false, hint: "enemies' hits don't push him back (fire and lava still do)",
      patches: [{ at: 0x8A28, on: "00000000", off: "E5040054" },
                { at: 0x8A5C, on: "8FAC0028240D001EA58D00261000000B00001025", off: "8FAC002C8FA400280C0934AF8D85018000408025" }] },
    // init_mario: flags = MARIO_NORMAL_CAP | MARIO_CAP_ON_HEAD (0x11, the li at ROM 0xFB98) plus the special
    // caps' flags (wing 0x08, metal 0x04, vanish 0x02). With capTimer 0 they never run out; set again every level and life.
    { id: "powerup", label: "Start with", kind: "choice", default: "none", ints: [{ at: 0xFB98 }],
      options: [{ id: "none", label: "His cap", value: 0x11 }, { id: "wing", label: "Wing cap", value: 0x19 }, { id: "metal", label: "Metal cap", value: 0x15 },
                { id: "vanish", label: "Vanish cap", value: 0x13 }, { id: "wingmetal", label: "Wing + Metal", value: 0x1D }] },
    // Bosses' health, from 3 hits (Wiggler and Eyerok's hands: their own counting) down to 1: King Bob-omb and the
    // Whomp King (SET_INT(oHealth, 3) in their behaviours, and o->oHealth = 3 where they reset), the Big Boos (oHealth = 3),
    // Bowser's last fight (sBowserHealth { 1, 1, 3 }), Eyerok's and Wiggler's hitboxes (health 4 -> 2). Ordinary
    // enemies already go down in one hit.
    { id: "onehit", label: "Bosses go down in one hit", kind: "toggle", default: false,
      ints: [{ at: 0x21A03C, on: 1, off: 3 }, { at: 0x21C9C0, on: 1, off: 3 }, { at: 0x622D8, on: 1, off: 3 }, { at: 0x7F998, on: 1, off: 3 }, { at: 0x81E30, on: 1, off: 3 }],
      bytes: [{ at: 0xEB5F6, on: 1, off: 3 }, { at: 0xEDCAA, on: 2, off: 4 }, { at: 0xED926, on: 2, off: 4 }] },
  ],
  // ready-made hats (the shapes are in sm64_hats.js, made by dev/gen_hats.rb): each goes on in place of the cap on
  // his head, close up and far away (metal Mario draws the same lists). The cap's brim folds back (head-space y past
  // 88, the forehead) and the rest stays under the hat in hair colours. The hat goes in spare room, so the segment keeps
  // its size: making Mario's data bigger runs the game out of memory (it hangs loading the castle grounds). The wing cap's wings (16 geo nodes) move to
  // the hat's sides. Not changed: the cap in his hand and the cap that flies off (other models).
  hat: { seg: "mario", caps: [0x040116F8, 0x04018370], emblems: [0x040112B0, 0x04018270], emblemLift: 5, fold: { axis: 1, max: 88 },
         lights: { under: 0x78, hat: 0x18 },
         spare: [[0x4890, 0x7890]],
         // the hat frame (dev/gen_hats.rb); tuck squashes the leftover cap into a low dome so a snug hat covers it;
         // Size scales the whole hat about the frame's centre
         frame: { center: [117, -2], up: [0.8949343616020251, -0.44619781310980877], fwd: [0.44619781310980877, 0.8949343616020251] },
         tuck: { from: 10, ramp: 40, u: 0.45, r: 0.72 },
         size: { min: 0.8, max: 1.3 },
         spare: [[0x4890, 0x7890]], // six eye pictures the game never shows (two unused closed, right, left, up, down)
         wings: [0x127D58, 0x127D90, 0x12844C, 0x128484, 0x128864, 0x12889C, 0x128F58, 0x128F90, 0x1292E0, 0x129318, 0x129944, 0x12997C, 0x129CCC, 0x129D04, 0x12A340, 0x12A378] },
  // Colours that live in pictures. `slot`: the pictures follow that colour slot (the moustache and sideburns are their
  // own pictures, but should match the hair). Otherwise the tint gets its own row (eye colour). `pick` says which
  // pixels change: "opaque" = all drawn ones, "blue" = the irises. Each picture's commonest such colour becomes the
  // new colour and the rest keep their brightness relative to it. Only the page uses this; builds see the pictures.
  tints: [
    { id: "hair", slot: "hair", textures: ["moustache", "sideburns"], pick: "opaque" },
    { id: "eyes", label: "Eyes", textures: ["eyes", "eyes_half"], pick: "blue" },
  ],
  // The preview: segment 4 is the unpacked Mario data, 0x17 his geo layouts (stored raw at 0x1279B0).
  // geo = mario_geo_load_body; anim = the Mario animation table, MARIO_ANIM_IDLE_HEAD_LEFT (0xC3), first frame.
  // modes: the cap power-ups. Wing cap = the normal body with the cap's wings (hidden by the game otherwise);
  // metal cap = mario_metal_geo_body (0x17001AC4), the metal picture wrapped all over him.
  preview: { segments: { "04": "mario", "17": 0x1279B0 }, geo: 0x17002CE0, anim: { table: 0x4EC000, index: 0xC3, frame: 0 }, scaleBy: ["size", "shape"],
    modes: { normal: { label: "Normal", geo: 0x17002CE0 }, wing: { label: "Wing cap", geo: 0x17002CE0, wings: true }, metal: { label: "Metal cap", geo: 0x17001AC4 } } },
  // main colours; shades are half of each (as in the game)
  presets: {
    "Original": {},
    "Green (Luigi)": { cap: "00A000", overalls: "0000A0", abilities: { jump: "higher", gravity: "floaty", shape: "tall" } },
    "Yellow & purple (Wario)": { cap: "FFE000", overalls: "8000B0", shoes: "008000", abilities: { shape: "bigwide" } },
    "Purple & black (Waluigi)": { cap: "7000C0", overalls: "303030", shoes: "F08000", abilities: { shape: "verytall" } },
    "Fire": { cap: "FFFFFF", overalls: "FF0000" },
    "Gold": { cap: "FFC020", overalls: "C08000", gloves: "FFE080", shoes: "805000" },
  },
});
