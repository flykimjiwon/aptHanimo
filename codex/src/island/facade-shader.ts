import { Color, MeshStandardMaterial } from "three";
import type { IslandPalette } from "./palettes";
import { SUN } from "./sun";

// Draws windows from metres along and up the wall instead of a repeated picture, so every
// building keeps its own floor count. Panes sit behind the wall surface: the shift between the
// opening and the glass is worked out from the viewing angle, which gives real-looking reveals
// without modelling each window. Window layout, curtains and lights are staging.
//
// facadeA = metres along the wall, metres up, wall length, wall height
// facadeB = layout, floor height, building seed, foot + 10 × crown floors
const VERTEX = `
attribute vec4 facadeA;
attribute vec4 facadeB;
attribute vec3 facadeTone;
varying vec4 vFa;
varying vec4 vFb;
varying vec3 vFn;
varying vec3 vTone;`;
const HELPERS = `
varying vec4 vFa;
varying vec4 vFb;
varying vec3 vFn;
varying vec3 vTone;
uniform vec3 fGlass;
uniform vec3 fFrame;
uniform vec3 fSky;
uniform vec3 fSun;
uniform float fNight;
float fGlassMask = 0.0;
vec3 fGlow = vec3(0.0);
// How much of a pixel of width w around x lies between a and b.
float fSpan(float x, float a, float b, float w) {
  return clamp((min(x + w * 0.5, b) - max(x - w * 0.5, a)) / w, 0.0, 1.0);
}
float fBox(vec2 p, vec4 r, vec2 w) { return fSpan(p.x, r.x, r.z, w.x) * fSpan(p.y, r.y, r.w, w.y); }
float fHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float fNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;
const SURFACE = `
  {
    float layout_ = floor(vFb.x + 0.5), fh = vFb.y, seed = vFb.z;
    float foot = mod(vFb.w + 0.5, 10.0) - 0.5, crown = floor(vFb.w / 10.0 + 0.01);
    float u = vFa.x, v = vFa.y, len = vFa.z, tall = vFa.w;
    vec2 w = max(fwidth(vFa.xy), vec2(0.0005));
    float fine = 1.0 - smoothstep(0.02, 0.06, max(w.x, w.y));
    float level = floor(v / fh), levels = floor(tall / fh + 0.5), y = v - level * fh;
    vec3 wall = diffuseColor.rgb;
    // Weather: faint vertical streaks and patches, never the same on two walls.
    wall *= 1.0 + (fNoise(vec2(u * 0.9 + seed * 71.0, v * 0.07)) - 0.5) * 0.09 + (fNoise(vec2(u * 9.0, v * 9.0)) - 0.5) * 0.05 * fine;
    if (layout_ == 4.0 && seed > 0.45) {
      // Brick courses, only once they are large enough to see.
      vec2 b = vec2(u, v) / vec2(0.23, 0.078);
      b.x += 0.5 * mod(floor(b.y), 2.0);
      vec2 e = abs(fract(b) - 0.5);
      float joint = max(smoothstep(0.44, 0.48, e.x), smoothstep(0.36, 0.44, e.y));
      wall *= mix(1.0, (0.9 + 0.2 * fHash(floor(b))) * (1.0 - 0.2 * joint), fine);
    }
    if (foot > 0.5 && foot < 1.5 && level < 2.0) {
      float s = fSpan(mod(v, 0.75), 0.0, 0.03, w.y) + fSpan(mod(u + 0.6 * mod(floor(v / 0.75), 2.0), 1.2), 0.0, 0.03, w.x);
      wall = mix(wall, vTone, 0.32) * (0.88 + 0.1 * fHash(floor(vec2(u / 1.2, v / 0.75)))) * (1.0 - 0.25 * min(s, 1.0));
    }
    if (crown > 0.5 && level >= levels - crown && v < tall) wall = vTone;
    if (level > 0.5 && v < tall) wall *= 1.0 - 0.22 * fSpan(y, 0.0, 0.06, w.y);
    // Ground dirt and less light near the foot.
    wall *= mix(0.86, 1.0, smoothstep(0.0, 6.0, v));

    float exists = 0.0, panels = 2.0, deep = 0.24, x = u, id = 0.0, vent = 0.0, rail = 0.0, bar = 0.07;
    vec4 r = vec4(0.0);
    if (v > 0.0 && v < tall && layout_ > 0.5) {
      if (level < 0.5 && (foot > 2.5 || (foot > 1.5 && layout_ != 3.0))) {
        float n = max(1.0, floor(len / 4.4 + 0.5)), cw = len / n;
        id = floor(u / cw); x = u - id * cw;
        exists = 1.0; panels = 3.0; deep = 0.5;
        r = vec4(0.22, 0.1, cw - 0.22, fh - 0.95);
        // Shop fascia: plain colour boards, no made-up names.
        float board = fSpan(y, fh - 0.88, fh - 0.2, w.y) * fSpan(x, 0.12, cw - 0.12, w.x), h = fHash(vec2(id + seed * 37.0, 3.0));
        vec3 paint = h < 0.3 ? vec3(0.16, 0.22, 0.26) : h < 0.5 ? vec3(0.45, 0.13, 0.08) : h < 0.7 ? vec3(0.07, 0.24, 0.18) : h < 0.85 ? vec3(0.72, 0.68, 0.58) : vec3(0.08, 0.16, 0.36);
        wall = mix(wall, paint * mix(1.0, 0.55, fNight), board);
        fGlow += paint * board * fNight * 0.5;
      } else if (layout_ == 1.0 || layout_ == 2.0) {
        float n = max(1.0, floor(len / 12.4 + 0.5)), uw = len / n, unit = floor(u / uw), t = u - unit * uw;
        exists = 1.0;
        if (len < 9.0) {
          float m = max(1.0, floor(len / 3.9 + 0.5)), cw = len / m;
          id = floor(u / cw); x = u - id * cw;
          r = layout_ == 1.0 ? vec4(0.4, 0.75, cw - 0.4, fh - 0.45) : vec4(cw * 0.5 - 0.8, 0.95, cw * 0.5 + 0.8, fh - 0.55);
        } else if (layout_ == 1.0) {
          float a = 0.29 * uw, c = 0.71 * uw;
          if (t < a) { id = unit * 3.0; x = t; r = vec4(0.42, 0.95, a - 0.3, fh - 0.45); }
          else if (t < c) { id = unit * 3.0 + 1.0; x = t - a; r = vec4(0.3, 0.32, c - a - 0.3, fh - 0.42); panels = 4.0; rail = 1.0; deep = 0.42; }
          else { id = unit * 3.0 + 2.0; x = t - c; r = vec4(0.3, 0.95, uw - c - 0.42, fh - 0.45); }
        } else {
          float a = 0.3 * uw, c = 0.5 * uw, d = 0.78 * uw;
          if (t < a) { id = unit * 4.0; x = t; r = vec4(a * 0.5 - 0.95, 0.95, a * 0.5 + 0.95, fh - 0.5); }
          else if (t < c) { id = unit * 4.0 + 1.0; x = t - a; float m = (c - a) * 0.5; r = vec4(m - 0.5, 1.1, m + 0.5, fh - 0.55); vent = 1.0; panels = 1.0; }
          else if (t < d) { id = unit * 4.0 + 2.0; x = t - c; float m = (d - c) * 0.5; r = vec4(m - 0.85, 1.2, m + 0.85, fh - 0.5); }
          else {
            // Stair landings sit half a floor off from the rooms.
            id = unit * 4.0 + 3.0; x = t - d; float m = (uw - d) * 0.5;
            y = mod(v + fh * 0.5, fh); r = vec4(m - 0.7, 0.9, m + 0.7, fh - 0.75);
            exists = step(fh * 0.5, v) * step(v, tall - fh * 0.5);
          }
        }
      } else if (layout_ == 3.0) {
        if (len > 9.5) {
          float cw = len * 0.5; id = floor(u / cw); x = u - id * cw;
          float m = id < 0.5 ? cw * 0.42 : cw * 0.58;
          exists = 1.0; panels = 1.0; r = vec4(m - 0.45, 1.1, m + 0.45, fh - 0.6);
        }
      } else if (layout_ == 4.0) {
        float n = max(1.0, floor(len / 3.3 + 0.5)), cw = len / n;
        id = floor(u / cw); x = u - id * cw;
        float h = fHash(vec2(id + seed * 61.0, 9.0)), half_ = min(cw * 0.5 - 0.35, h < 0.3 ? 0.5 : 0.85);
        exists = step(0.6, half_ + 0.2) * step(0.1, h) * step(1.6, len);
        panels = h < 0.3 ? 1.0 : 2.0; deep = 0.18;
        r = vec4(cw * 0.5 - half_, h < 0.3 ? 1.35 : 1.0, cw * 0.5 + half_, fh - 0.55);
      } else if (layout_ == 5.0) {
        float n = max(1.0, floor(len / 5.2 + 0.5)), cw = len / n;
        id = floor(u / cw); x = u - id * cw;
        exists = 1.0; panels = 3.0; r = vec4(0.3, 0.85, cw - 0.3, fh - 0.55);
      } else if (layout_ == 6.0) {
        float n = max(1.0, floor(len / 4.5 + 0.5)), cw = len / n;
        id = floor(u / cw); x = u - id * cw;
        exists = 1.0; panels = 4.0; r = vec4(0.38, 0.85, cw - 0.38, fh - 0.5);
      } else {
        float n = max(1.0, floor(len / 6.0 + 0.5)), cw = len / n;
        id = floor(u / cw); x = u - id * cw;
        exists = 1.0; panels = 4.0; deep = 0.12; r = vec4(0.16, 0.62, cw - 0.16, fh - 0.06); bar = 0.05;
      }
      if (r.z - r.x < 0.3) exists = 0.0;
    }
    vec3 finish = wall;
    if (exists > 0.5) {
      vec3 side = vec3(vFn.z, 0.0, -vFn.x);
      vec3 toEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
      toEye = normalize((vec4(toEye, 0.0) * viewMatrix).xyz);
      float facing = max(dot(toEye, vFn), 0.14);
      vec2 p = vec2(x, y), slip = clamp(vec2(dot(toEye, side), toEye.y) / facing * deep, vec2(-0.9), vec2(0.9)), q = p - slip;
      float open_ = fBox(p, r, w), seen = fBox(q, r, w);
      float sunny = dot(fSun, vFn), lit = 1.0;
      if (sunny > 0.05) lit = fBox(q + clamp(vec2(dot(fSun, side), fSun.y) / sunny * deep, vec2(-3.0), vec2(3.0)), r, w);
      vec3 reveal = wall * (q.y < r.y ? 1.05 : 0.62);
      float pw = (r.z - r.x) / panels, along = (q.x - r.x) / pw, pane = floor(along);
      float edge = abs(fract(along + 0.5) - 0.5) * pw;
      float bars = max(fSpan(edge, -bar * 0.5, bar * 0.5, w.x), 1.0 - fBox(q, r + vec4(bar, bar, -bar, -bar), w));
      vec2 room = vec2(id + seed * 311.0, level + seed * 173.0);
      float h = fHash(room), h2 = fHash(room + 17.0), h3 = fHash(vec2(room.x * 5.0 + pane, room.y));
      float up = clamp((q.y - r.y) / (r.w - r.y), 0.0, 1.0);
      vec3 glass = fGlass * (0.7 + 0.6 * h3) + fSky * (0.05 + 0.1 * h3) * (0.4 + up) * (1.0 - fNight);
      // Curtains: drawn from one side, seen through the glass.
      float across = (q.x - r.x) / (r.z - r.x);
      if (h2 > 0.5) across = 1.0 - across;
      float drawn = step(0.5, h) * step(across, 0.15 + 0.6 * h2) * step(vent, 0.5);
      vec3 cloth = mix(vec3(0.52, 0.49, 0.43), vec3(0.34, 0.36, 0.36), h2) * (0.92 + 0.08 * sin(q.x * 42.0) * fine);
      glass = mix(glass, cloth, drawn * 0.55 * (1.0 - fNight));
      // Shops on the map keep their lights on in the evening.
      float on = fNight * step(h2, foot > 2.5 && level < 0.5 ? 1.0 : 0.4) * step(vent, 0.5);
      vec3 lamp = mix(vec3(1.0, 0.62, 0.28), vec3(1.0, 0.8, 0.52), h) * (0.42 + 0.4 * h3) * (1.0 - 0.35 * drawn);
      vec3 frame = fFrame;
      if (vent > 0.5 && h > 0.35) {
        float slat = abs(fract(q.y / 0.12) - 0.5) * 2.0;
        glass = fFrame * mix(0.62, 0.42 + 0.4 * slat, 1.0 - smoothstep(0.03, 0.07, w.y));
        on = 0.0;
      }
      float shade = mix(0.55, 1.0, lit);
      vec3 inside_ = mix(glass * mix(0.72, 1.0, lit), frame * shade, bars);
      finish = mix(wall, mix(reveal, inside_, seen), open_);
      fGlassMask = open_ * seen * (1.0 - bars) * (1.0 - step(0.5, vent) * step(0.35, h));
      fGlow += lamp * on * open_ * seen * (1.0 - bars);
      if (rail > 0.5) {
        // Glass balustrade with a handrail in the plane of the wall.
        float panel = fBox(p, vec4(r.x, r.y, r.z, r.y + 1.0), w), hand = fSpan(p.y, r.y + 0.98, r.y + 1.06, w.y) * fSpan(p.x, r.x, r.z, w.x);
        finish = mix(finish, finish * 0.8 + fSky * 0.07, panel * 0.7);
        finish = mix(finish, fFrame * 0.8, hand);
        fGlow *= 1.0 - 0.35 * panel;
      }
      // Sill below the opening catches light and throws a thin shadow.
      float sill = fSpan(y, r.y - 0.1, r.y, w.y) * fSpan(x, r.x - 0.08, r.z + 0.08, w.x), under = fSpan(y, r.y - 0.24, r.y - 0.1, w.y) * fSpan(x, r.x - 0.08, r.z + 0.08, w.x);
      if (layout_ != 7.0 && !(foot > 1.5 && level < 0.5)) finish = mix(mix(finish, wall * 1.1, sill), wall * 0.78, under * 0.8);
    }
    diffuseColor.rgb = finish;
  }`;

export function facadeMaterial(palette: IslandPalette): MeshStandardMaterial {
  const night = palette.night,
    material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: 2 }),
    uniforms = {
      fGlass: { value: night ? new Color("#182838") : new Color("#1c3a4c") },
      fFrame: { value: new Color(night ? "#8e9aa0" : "#eceae2") },
      fSky: { value: new Color(night ? "#31485f" : "#a9cbe0") },
      fSun: { value: SUN },
      fNight: { value: night ? 1 : 0 },
    };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>${VERTEX}`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
  vFa = facadeA;
  vFb = facadeB;
  vFn = normalize(mat3(modelMatrix) * normal);
  vTone = facadeTone;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>${HELPERS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>${SURFACE}`)
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.16, fGlassMask);",
      )
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\n  totalEmissiveRadiance += fGlow;",
      );
  };
  material.customProgramCacheKey = () => "facade";
  return material;
}
