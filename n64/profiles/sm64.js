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
  preview: { segments: { "04": "mario", "17": 0x1279B0 }, geo: 0x17002CE0, anim: { table: 0x4EC000, index: 0xC3, frame: 0 },
    modes: { normal: { label: "Normal", geo: 0x17002CE0 }, wing: { label: "Wing cap", geo: 0x17002CE0, wings: true }, metal: { label: "Metal cap", geo: 0x17001AC4 } } },
  // main colours; shades are half of each (as in the game)
  presets: {
    "Original": {},
    "Green (Luigi)": { cap: "00A000", overalls: "0000A0" },
    "Yellow & purple (Wario)": { cap: "FFE000", overalls: "8000B0", shoes: "008000" },
    "Purple & black (Waluigi)": { cap: "7000C0", overalls: "303030", shoes: "F08000" },
    "Fire": { cap: "FFFFFF", overalls: "FF0000" },
    "Gold": { cap: "FFC020", overalls: "C08000", gloves: "FFE080", shoes: "805000" },
  },
});
