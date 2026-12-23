// Oil paint of the наличники and their shutters (TSL): laid on thick many times, satin,
// brush lines along the board, cracks along the grain, chips (more on the weather side, on faces
// looking down and the lower edges), grey wood where the paint is gone. Only where the uv carries
// the casing mark (nalichniki.js casingU: u >= 500); every other painted surface keeps its
// colour and roughness exactly (the branch is skipped).
import { Fn, If, uv, vec3, vec4, float, floor, clamp, max, smoothstep, abs, dot, normalize, mix, length, fwidth, positionWorld, normalWorld, mx_noise_float } from 'three/tsl';
import { CASING_U, HORIZONTAL_U, WEAR_LEVELS } from './nalichniki.js';

// Weather side: south-south-west (sun and the winter wind; local +z is south).
const WEATHER = [-.45, 0, .89];
// Bare wood where the paint is gone: grey, weathered (linear albedo).
const GREY_WOOD = [.2, .19, .17];

// tint: the paint's own colour; the paint covers the wood texture's brown (most of it).
export const PAINT_COVER = .65;
export const casingWear = Fn(([albedo, tint]) => {
  const res = vec4(vec3(albedo), 1).toVar();
  const u = uv().x;
  // Metres per pixel, taken before the branch (derivatives need uniform control flow): the fine
  // parts fade out and the chip edges widen with it, so the paint never turns into speckle.
  const fp = length(fwidth(positionWorld)).toVar();
  If(u.greaterThan(500), () => {
    const horiz = u.greaterThan(CASING_U + HORIZONTAL_U - 500).select(float(1), float(0));
    const level = floor(u.sub(horiz.mul(HORIZONTAL_U).add(CASING_U)).div(64).add(.5));
    const wear = clamp(level.div(WEAR_LEVELS - 1), 0, 1);
    const p = positionWorld, n = normalWorld;
    // Across and along the grain: boards across the window run along the wall, the others up.
    const side = normalize(vec3(n.z, 0, n.x.negate()).add(vec3(1e-4, 0, 0)));
    const inWall = dot(p, side);
    const across = mix(inWall, p.y, horiz), along = mix(p.y, inWall, horiz);
    // Brush lines along the board, a few per centimetre, faint.
    const brush = mx_noise_float(vec3(across.mul(160), along.mul(2.2), 3.1)).mul(.06).mul(float(1).sub(smoothstep(.002, .006, fp)));
    // Cracks along the grain, thin, more with age.
    const crackN = abs(mx_noise_float(vec3(across.mul(38), along.mul(.9), 11.7)));
    // (Fresh paint: wear 0 would make both smoothstep edges 0, undefined on the GPU; the edge
    // never goes under 1e-4 and the wear factor still takes the cracks out.)
    const crack = float(1).sub(smoothstep(0, max(wear.mul(.045), 1e-4), crackN)).mul(wear.greaterThan(0).select(float(1), float(0)))
      .mul(float(1).sub(smoothstep(.006, .02, fp)));
    // Chips: where two octaves of noise rise over a threshold lowered by age, weather and faces
    // looking down.
    const weather = clamp(dot(n, vec3(...WEATHER)).mul(.5).add(.5), 0, 1), down = clamp(n.y.negate(), 0, 1);
    // Flakes drawn out along the grain (about 1 : 4), small ones on top.
    // (No small round flakes on top: they read as lichen.)
    const c = mx_noise_float(vec3(across.mul(34), along.mul(8), p.y.mul(3)));
    const thr = float(1.1).sub(wear.mul(float(.28).add(weather.mul(.4)).add(down.mul(.45))));
    const edge = fp.mul(40).add(.03), chip = smoothstep(thr, thr.add(edge), c);
    const rim = smoothstep(thr.sub(.06), thr, c).sub(chip).mul(float(1).sub(smoothstep(.004, .012, fp)));
    const grain = mx_noise_float(vec3(across.mul(90), along.mul(1.5), 5.3)).mul(.25).mul(float(1).sub(smoothstep(.004, .012, fp))).add(.9);
    const wood = vec3(...GREY_WOOD).mul(grain);
    let col = mix(vec3(albedo), vec3(tint), PAINT_COVER).mul(brush.add(1)).mul(float(1).sub(crack.mul(.4))).mul(float(1).sub(rim.mul(.18)));
    col = mix(col, wood, chip);
    // Satin, not gloss (no halo round a white board in the sun), bare wood rough.
    res.assign(vec4(col, mix(float(1), float(1.15), chip)));
  });
  return res;
});
