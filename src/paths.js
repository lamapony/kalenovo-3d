import * as THREE from 'three/webgpu';
import {
  texture, uv, vec2, vec3, float, mix, smoothstep, exp, abs, max, normalMap, mx_noise_float, positionWorld, attribute,
  cameraPosition,
} from 'three/tsl';
import { wayLines, MAIN_STREET_WIDTH } from './village/plan.js';
import { textureSet } from './textures.js';
import { season } from './season.js';
import { chainageRange, polylineTail, cornerFill } from './village/street.js';
import { sampleMask } from './village/kit/groundMask.js';
import { hexTiling } from './hexTile.js';

// Cross-section height profile (metres above the sampled ground) for offset o.
function profile(o, hw, bank, water) {
  const a = Math.abs(o);
  if (water) return a > hw ? .1 * Math.sin(Math.PI * Math.min(1, (a - hw) / bank)) : -.02;
  // Just outside the track: a low grass lip, then the ribbon settles back onto the ground.
  if (a > hw && season.summer) return .08 * Math.sin(Math.PI * Math.min(1, (a - hw) / bank));
  if (a > hw) return .17 * Math.sin(Math.PI * Math.min(1, (a - hw) / bank)) * (1 - .25 * Math.min(1, (a - hw) / bank));
  return .02 * (1 - (a / hw) ** 2);
}

// Height of the main street ribbon above the sampled ground at distance a from its centreline
// (0 outside it), for things that lie on the verge (verge.js): lift + cross-section profile.
export function mainStreetLift(a, width = MAIN_STREET_WIDTH) {
  const hw = width / 2, bank = season.summer ? 2 : 1.9;
  return a < hw + bank ? .1 + profile(a, hw, bank, false) : 0;
}

// Continuous ribbon along a polyline, resampled to follow the terrain. uv = (distance, offset) metres,
// uv1 = (half width, bank width) so the shader can place ruts and soft edges in metres.
// fade (0..1) dissolves a free end over fadeStart / fadeEnd metres, so a way that stops
// (dead end, or a T junction inside another road) has no hard cut across the snow.
function ribbonGeometry(points, width, bank, ground, { water = false, lift = .1, columns = 14, step = 2.2, fadeStart = 0, fadeEnd = 0, walk = null, bare = null, dense = null } = {}) {
  const hw = width / 2, W2 = hw + bank;
  // Cross-section offsets: uniform, or dense = [bank columns per side, track columns] so the
  // track has denser vertices than its banks.
  const offsets = [];
  if (dense) {
    const [nb, nr] = dense;
    for (let j = 0; j < nb; j++) offsets.push(-W2 + bank * j / nb);
    for (let j = 0; j < nr; j++) offsets.push(-hw + 2 * hw * j / nr);
    for (let j = 0; j <= nb; j++) offsets.push(hw + bank * j / nb);
    columns = offsets.length - 1;
  } else for (let j = 0; j <= columns; j++) offsets.push(-W2 + 2 * W2 * j / columns);
  const samples = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i], len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) samples.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
  }
  if (samples.length < 2) return null;
  let total = 0;
  for (let i = 1; i < samples.length; i++) total += Math.hypot(samples[i][0] - samples[i - 1][0], samples[i][1] - samples[i - 1][1]);
  const smooth = t => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
  const fadeAt = d => Math.min(fadeStart > 0 ? smooth(d / fadeStart) : 1, fadeEnd > 0 ? smooth((total - d) / fadeEnd) : 1);
  const pos = [], uvs = [], uv1 = [], fades = [], walks = [], bares = [], idx = [];
  // walk: chainage range with a curb and walkway along the south edge (attribute 1 inside).
  const walkAt = d => walk ? smooth((d - walk[0] + 2) / 4) * smooth((walk[1] + 2 - d) / 4) : 0;
  let dist = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i], prev = samples[Math.max(0, i - 1)], next = samples[Math.min(samples.length - 1, i + 1)];
    if (i > 0) dist += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    let tx = next[0] - prev[0], tz = next[1] - prev[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    // Miter: widen at bends so the road keeps its width.
    let miter = 1;
    if (i > 0 && i < samples.length - 1) {
      const ax = p[0] - prev[0], az = p[1] - prev[1], al = Math.hypot(ax, az) || 1;
      miter = Math.min(1.6, 1 / Math.max(.2, Math.abs((ax / al) * tx + (az / al) * tz)));
    }
    const nx = -tz * miter, nz = tx * miter;
    for (let j = 0; j <= columns; j++) {
      const o = offsets[j];
      const x = p[0] + nx * o, z = p[1] + nz * o;
      pos.push(x, ground(x, z) + lift + profile(o, hw, bank, water), z);
      uvs.push(dist, o); uv1.push(hw, bank); fades.push(fadeAt(dist)); walks.push(tx * o > 0 ? walkAt(dist) : 0); // south side only (normal z = tx * o)
      bares.push(bare && Math.abs(o) > hw * .75 ? bare(x, z) : 0);
    }
    if (i > 0) for (let j = 0; j < columns; j++) {
      const a = (i - 1) * (columns + 1) + j, b = a + columns + 1;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
  g.setAttribute('fade', new THREE.Float32BufferAttribute(fades, 1));
  g.setAttribute('walk', new THREE.Float32BufferAttribute(walks, 1));
  g.setAttribute('bare', new THREE.Float32BufferAttribute(bares, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Triangle winding above gives downward normals when offsets run left->right; flip if needed.
  const nrm = g.attributes.normal;
  let upSum = 0; for (let i = 0; i < nrm.count; i++) upSum += nrm.getY(i);
  if (upSum < 0) { g.setIndex(idx.map((v, i) => idx[i - (i % 3) + (2 - (i % 3))])); g.computeVertexNormals(); }
  return g;
}

// Two layers per road: 'bank' (snow shoulder, whole ribbon) and 'surface' (packed
// track, alpha = onRoad). Every bank draws before every surface (renderOrder), so
// where ways meet, one road's snow shoulder never paints over another's track.
// oneSided: only the right edge (o > 0) is a road edge; the left side is all lane and fades out
// over its last 1.5 m (the asphalt filling a rounded corner up to its curb, laid over the lanes).
function roadMaterial(layer, textures = null, { asphalt = false, oneSided = false } = {}) {
  const road = textureSet('road'), ruts = textureSet('ruts'), snow = textureSet('snow');
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const fade = attribute('fade', 'float');
  const d = uv().x, o = uv().y, hw = uv(1).x, bank = uv(1).y, a = oneSided ? max(o, 0) : abs(o);
  const n1 = mx_noise_float(vec2(d.mul(.21), o.mul(.6))), n2 = mx_noise_float(vec2(d.mul(1.3), o.mul(2.1)));
  const edge = hw.sub(.35).add(n1.mul(.45));
  const onRoad = float(1).sub(smoothstep(edge.sub(.45), edge.add(.35), a));
  // Wheel ruts: one pair near the centre, a second pair on wide roads.
  const c1 = hw.mul(.36).min(.85), c2 = hw.sub(.95);
  const wide = smoothstep(2.6, 3.1, hw);
  const wobble = mx_noise_float(vec2(d.mul(.05), float(3.7))).mul(.18);
  const ar = abs(o.add(wobble));
  const gr = (c, wdt) => exp(ar.sub(c).div(wdt).pow(2).negate());
  const rut = max(gr(c1, .3), gr(c2, .3).mul(wide)).mul(n2.mul(.3).add(.85)).clamp(0, 1);
  const rutCore = max(gr(c1, .12), gr(c2, .12).mul(wide)).mul(smoothstep(-.2, .4, n1));
  const uvR = vec2(o, d).mul(1 / 2.6), uvS = vec2(o, d).mul(1 / 3.2);
  const packed = texture(road.color, uvR).rgb.mul(vec3(.93, .9, .86));
  const dirty = texture(ruts.color, uvR.mul(1.3)).rgb.mul(vec3(.6, .55, .5));
  const bankCol = texture(snow.color, uvS).rgb.mul(vec3(.96, .96, .97));
  // Between the ruts the packed snow is greyed by traffic; ruts are dark, polished and icy.
  const traffic = smoothstep(hw, hw.mul(.3), a).mul(.12).mul(n1.add(1));
  const roadCol = mix(mix(packed, packed.mul(vec3(.82, .8, .78)), traffic), dirty, rut.mul(.85)).mul(float(1).sub(rutCore.mul(.25)));
  m.normalNode = normalMap(texture(road.normal, uvR), vec2(.9, .9));
  m.metalnessNode = float(0);
  if (season.summer) {
    // The street is warm-brown trodden mud after rain (Street View east/015 N+S, east/019,
    // west/027, Aug 2021): deep tyre ruts, clods and tyre prints, dark wet lows. The CC0 Muddy
    // Tracks set is laid in road coordinates (its tracks run along the chainage) with stochastic
    // hex tiling (no repeat), read for its brightness on the calibrated warm mud colour; its
    // height map decides where the mud is wet (the lowest texels, mostly in the ruts).
    const mudSet = textures?.mud;
    const pw = positionWorld.xz;
    const blot = mx_noise_float(pw.mul(.33)).add(mx_noise_float(pw.mul(1.1)).mul(.5));
    const hex = mudSet ? hexTiling(vec2(o, d).div(mudSet.tile), { cell: 1.6 }) : null;
    const mudLum = hex ? hex.sample(mudSet.map).rgb.dot(vec3(.2126, .7152, .0722)).div(.0392).pow(1.6) : float(1);
    const H = hex ? hex.sample(mudSet.disp).r : float(.25);
    // Clods and ridges (high texels) are drier and lighter, the lows darker.
    const relief = smoothstep(.19, .36, H);
    const dirt = vec3(.27, .165, .074).mul(mix(float(1), mudLum, .85)).mul(relief.mul(.45).add(.8))
      .mul(n1.mul(.1).add(1)).mul(blot.mul(.12).add(1));
    // Damp darker mud in blotches, mostly in and beside the ruts and towards the edges.
    const damp = smoothstep(.15, .75, blot.add(rut.mul(.45)).add(smoothstep(hw.mul(.5), hw, a).mul(.25)));
    const mud = mix(dirt, dirt.mul(vec3(.6, .54, .48)), damp.mul(.7));
    const rutDirt = mix(mud, mud.mul(vec3(.66, .62, .58)), rut.mul(.7)).mul(float(1).sub(rutCore.mul(.15)));
    // Standing water: the lowest texels of the height map inside the ruts and damp blotches, plus
    // rare larger puddles where a rut stays low.
    const pool = smoothstep(.5, .62, mx_noise_float(pw.mul(.12)).add(blot.mul(.25))).mul(rut.mul(1.3).clamp(0, 1));
    const lows = smoothstep(.232, .185, H).mul(rut.mul(.9).add(damp.mul(.5)).add(.25).clamp(0, 1));
    // Crown strip between the inner ruts carries a thin line of grass on quiet roads.
    // (Not on the asphalt of the main street.)
    const crown = asphalt ? float(0) : smoothstep(c1.mul(.55), float(0), ar).mul(smoothstep(-.1, .4, n2)).mul(.5);
    // No grassy fringe where the yard mask has bare ground at the verge (attribute bare).
    // The fringe is broken tufts of mid-green grass with mud between (refs), not a smooth band.
    const tufts = smoothstep(-.15, .35, mx_noise_float(pw.mul(1.7)).add(n2.mul(.4)));
    // Along the curb of the east stretch the road edge is a bank of dark, cloddy churned mud with no
    // grass (Street View east/016 S), elsewhere a broken grassy fringe.
    const walkAttr = attribute('walk', 'float');
    const clodBank = walkAttr.mul(smoothstep(hw.mul(.72), hw.sub(.2), a.add(n2.mul(.4))));
    const grassy = smoothstep(hw.mul(.8), hw.add(.3), a.add(n2.mul(.5))).mul(.75).mul(tufts).mul(float(1).sub(attribute('bare', 'float')))
      .mul(float(1).sub(walkAttr)).max(crown);
    // Same sparse-grass photo texture and white balance as the terrain lawn beyond the verge, so
    // the fringe and verge carry blade-scale detail instead of a smooth flat green.
    const sgrass = textures?.sgrass;
    const lawn = sgrass ? mix(texture(sgrass.map, pw.div(2)).rgb, texture(sgrass.map, vec2(pw.x.mul(.8253).sub(pw.y.mul(.5646)), pw.x.mul(.5646).add(pw.y.mul(.8253))).div(7.4)).rgb, .4)
      .mul(vec3(1.7, 3.5, 11)).mul(vec3(.95, 1, .8)) : vec3(.1, .16, .04);
    // Verge grass takes only the photo's brightness on an olive colour (its pale straw blades went
    // blue-grey under the white balance: a grey veil over the verge).
    const lawnOlive = vec3(.1, .135, .012).mul(mix(float(1), lawn.dot(vec3(.2126, .7152, .0722)).div(.134), .6));
    const fringe = lawnOlive.mul(n2.mul(.2).add(1));
    // Wet mud: dark, smoother and slightly glossy, no open sky reflection.
    const wet = pool.max(lows.mul(.85)).mul(float(1).sub(grassy));
    const clods = dirt.mul(vec3(.52, .46, .4)).mul(mix(float(1), relief.mul(1.4), .6));
    let asph = float(0), sealed = float(0);
    if (asphalt && layer === 'surface') {
      // Main street: worn village asphalt (Dima 29.11.2026; Street View east/001 N looks down at
      // it: light warm-grey bleached asphalt, dark sealed crack repairs, darker patches, sand
      // drifted over the edges; west/001-017 show the same pale lane), about 7 m wide with dirt
      // shoulders out to the verge. No ruts, no puddles on it.
      const near = smoothstep(70, 15, positionWorld.distance(cameraPosition));
      const ae = hw.sub(1.55).add(n1.mul(.3)).add(mx_noise_float(pw.mul(.9)).mul(.12));
      asph = float(1).sub(smoothstep(ae.sub(.05), ae.add(.05), a));
      const grain = mx_noise_float(pw.mul(11)).add(mx_noise_float(pw.mul(29))).mul(.5);
      const tone = mx_noise_float(pw.mul(.13)).add(mx_noise_float(pw.mul(.55)).mul(.5));
      const base = vec3(.27, .215, .15).mul(grain.mul(near.mul(.06)).add(1)).mul(tone.mul(.07).add(1))
        .mul(mix(float(1), mudLum.clamp(.4, 1.8), .18));
      // Darker smudges (oil, damp) and rectangular repair patches of newer, darker asphalt.
      const smudge = smoothstep(.35, .85, mx_noise_float(pw.mul(.4)).add(mx_noise_float(pw.mul(1.6)).mul(.4)));
      let col = mix(base, base.mul(vec3(.74, .73, .72)), smudge.mul(.55));
      // Repair patches: rare, a few metres long, ragged edges, a bit darker than the old surface.
      const cs = vec2(d.div(4.3), o.div(2.4)), cell = cs.floor();
      const f = cs.fract().add(vec2(mx_noise_float(pw.mul(1.9)), mx_noise_float(pw.mul(1.9).add(5.1))).mul(.05));
      const pick = mx_noise_float(cell.mul(vec2(1.37, 2.71)).add(.31));
      const box = smoothstep(.12, .15, f.x).mul(smoothstep(.88, .85, f.x)).mul(smoothstep(.16, .19, f.y)).mul(smoothstep(.84, .81, f.y));
      const patch = smoothstep(.36, .38, pick).mul(box);
      col = mix(col, base.mul(vec3(.8, .79, .79)), patch.mul(.75));
      // Cracks: dark sealed repairs meandering mostly along the lane (east/001), in some stretches
      // only; fine open cracks near the camera.
      const warp = vec2(mx_noise_float(pw.mul(.23)), mx_noise_float(pw.mul(.23).add(7.3)));
      const zone = smoothstep(.15, .38, mx_noise_float(pw.mul(.06).add(3.1)));
      const far = smoothstep(90, 25, positionWorld.distance(cameraPosition));
      // Line width in metres: the noise value over its finite-difference gradient (so a crack that
      // turns across the lane does not swell), with a jagged edge.
      const cn = (oo, dd) => mx_noise_float(vec2(oo.mul(.42), dd.mul(.09)).add(warp.mul(.5)));
      const c0 = cn(o, d), cgrad = vec2(cn(o.add(.05), d).sub(c0), cn(o, d.add(.05)).sub(c0)).length().div(.05).max(.001);
      const cdist = abs(c0).div(cgrad).add(mx_noise_float(pw.mul(7)).mul(.012));
      sealed = smoothstep(.035, .015, cdist).mul(zone).mul(far);
      const fine = smoothstep(.014, .005, abs(mx_noise_float(vec2(o.mul(1.1), d.mul(.6)).add(warp)))).mul(zone).mul(near);
      col = mix(col, vec3(.07, .065, .06), sealed.mul(.65)).mul(float(1).sub(fine.mul(.3)));
      // Sand and dust blown onto the asphalt from the shoulders.
      const dust = smoothstep(ae.sub(1.3), ae, a.add(n2.mul(.4))).mul(smoothstep(-.3, .3, blot));
      asph = asph.mul(float(1).sub(dust.mul(.15)));
      col = mix(col, dirt.mul(vec3(1.25, 1.2, 1.15)), dust.mul(.4));
      // Shoulder beyond the asphalt: dry packed earth, dark cloddy mud along the east curb.
      const shoulder = mix(mud, clods, clodBank);
      m.colorNode = mix(mix(mix(shoulder, col, asph), fringe, grassy.mul(float(1).sub(asph))), mud.mul(vec3(.42, .39, .36)), wet.mul(.6).mul(float(1).sub(asph)));
    } else {
      m.colorNode = mix(mix(mix(rutDirt, clods, clodBank), fringe, grassy), rutDirt.mul(vec3(.42, .39, .36)), wet.mul(.85));
    }
    // Relief: the mud normal map (tracks along the chainage: texture u = offset, v = chainage, so
    // its x/y swap into the ribbon's uv frame); flat on asphalt.
    if (hex) {
      const tn = hex.sample(mudSet.normal).xy.mul(2).sub(1).mul(float(1).sub(wet.mul(.7))).mul(float(1).sub(asph.mul(.9)));
      m.normalNode = normalMap(vec3(vec2(tn.y, tn.x).mul(.5).add(.5), 1));
    }
    m.roughnessNode = mix(mix(float(.95), float(.55), wet), mix(float(.9), float(.62), sealed), asph);
    if (layer === 'bank') {
      // Verge: a thin crumbling dirt lip, then continuous August sward right beside the track,
      // with a damp, lusher ditch line just outside it (the ditch is painted, the terrain mesh
      // is too coarse to carve it). Muddy wheel scars break the lip here and there.
      const out = a.sub(hw);
      // Mid-green like the terrain grass beyond it (a darker sward read as a smooth dark band).
      // Olive yellow-green with almost no blue and bright/dark clumps, matching the rough verge
      // grass of the terrain beside it (Street View east/005, west/027).
      const swardClump = smoothstep(-.35, .45, mx_noise_float(pw.mul(.85)).add(n2.mul(.25)));
      const sward = lawnOlive.mul(n2.mul(.15).add(1)).mul(mix(vec3(.7, .78, .85), vec3(1.2, 1.18, .8), swardClump));
      const lip = smoothstep(-.15, .45, out.add(n2.mul(.35)));
      const scar = smoothstep(.55, .85, mx_noise_float(vec2(d.mul(.09), float(8.1)))).mul(smoothstep(1.3, .2, out));
      // Trodden mud patches and dark earth clods in the verge (east/005, west/027).
      const patchy = smoothstep(.35, .6, mx_noise_float(pw.mul(.45)).add(mx_noise_float(pw.mul(2.3)).mul(.35))).mul(smoothstep(1.8, .3, out));
      const ditch = exp(out.sub(bank.mul(.55)).div(bank.mul(.2)).pow(2).negate()).mul(smoothstep(-.4, .3, n1));
      const verge = mix(mix(dirt.mul(.9), sward, lip), dirt.mul(vec3(.62, .58, .52)), scar.mul(.8).max(patchy.mul(.85)));
      const grassVerge = mix(verge, sward.mul(vec3(.85, .95, .8)), ditch.mul(.5));
      // East part: a dusty packed walkway behind the curb (the curb itself is geometry).
      const walkBand = smoothstep(.2, .45, out).mul(float(1).sub(smoothstep(1.5, 1.9, out.add(n2.mul(.3)))));
      const walkway = mix(dirt.mul(vec3(1.05, 1.03, 1.0)), sward, smoothstep(.45, .8, n2.mul(.5).add(mx_noise_float(pw.mul(.7))).mul(.5).add(.3)).mul(.35));
      // Where the yard ground mask has a trodden apron, drive or wicket path at the verge
      // (passport fence.apronM, e.g. the bare mud in front of the striped fence in east/015),
      // the verge is that bare dirt too instead of sward.
      const bareVerge = mix(grassVerge, dirt.mul(vec3(.9, .88, .85)), smoothstep(.15, .7, attribute('bare', 'float').add(n2.mul(.2))));
      const curbMud = mix(bareVerge, clods, walkAttr.mul(float(1).sub(smoothstep(.15, .4, out))));
      m.colorNode = mix(curbMud, walkway, walkBand.mul(walkAttr));
      m.opacityNode = float(1).sub(smoothstep(hw.add(bank.mul(.75)), hw.add(bank), a.add(n1.mul(.3)))).mul(fade);
      m.name = 'road verge (summer)';
    } else {
      m.opacityNode = oneSided ? onRoad.mul(fade).mul(smoothstep(hw.add(bank).negate(), hw.add(bank).negate().add(1.5), o)) : onRoad.mul(fade);
      m.name = oneSided ? 'worn asphalt corner' : asphalt ? 'worn asphalt street' : 'dry dirt road';
    }
    return m;
  }
  if (layer === 'bank') {
    m.colorNode = bankCol;
    m.roughnessNode = float(.9);
    m.opacityNode = float(1).sub(smoothstep(hw.add(bank.mul(.45)), hw.add(bank).sub(.05), a.add(n1.mul(.3)))).mul(fade);
    m.name = 'road snow bank';
  } else {
    m.colorNode = roadCol;
    m.roughnessNode = mix(float(.86), float(.52), max(rut.mul(.7), rutCore));
    m.opacityNode = onRoad.mul(fade);
    m.name = 'packed-snow road';
  }
  return m;
}

function iceMaterial() {
  const snow = textureSet('snow');
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const d = uv().x, o = uv().y, hw = uv(1).x, bank = uv(1).y, a = abs(o);
  const n = mx_noise_float(vec2(d.mul(.08), o.mul(.25))).add(mx_noise_float(positionWorld.xz.mul(.4)).mul(.4));
  const snowy = smoothstep(-.1, .35, n).max(smoothstep(hw.sub(1.5), hw.add(.5), a));
  const ice = vec3(.42, .55, .6).add(mx_noise_float(positionWorld.xz.mul(.9)).mul(.05));
  const uvS = vec2(o, d).mul(1 / 3);
  if (season.summer) {
    // Summer: open water, dark and glassy, with a muddy, grassy bank.
    const bankMix = smoothstep(hw.sub(1.2), hw.add(.6), a.add(n.mul(.6)));
    m.colorNode = mix(vec3(.035, .06, .06), vec3(.12, .14, .06), bankMix);
    m.roughnessNode = mix(float(.06), float(.9), bankMix);
  } else {
    m.colorNode = mix(ice, texture(snow.color, uvS).rgb, snowy);
    m.roughnessNode = mix(float(.12), float(.85), snowy);
  }
  m.metalnessNode = float(0);
  m.opacityNode = float(1).sub(smoothstep(hw.add(bank.mul(.4)), hw.add(bank), a)).mul(attribute('fade', 'float'));
  m.name = 'river ice';
  return m;
}

export function createPaths(features, meta, ground, { textures = null, walkway = null, groundMask = null } = {}) {
  const group = new THREE.Group(), exclusions = [];
  const lines = wayLines(features, meta);
  const bankMat = roadMaterial('bank', textures), surfaceMat = roadMaterial('surface', textures), iceMat = iceMaterial();
  // Summer main street: worn asphalt lane (its verge layer is the shared one).
  const mainBankMat = bankMat;
  const mainSurfaceMat = season.summer ? roadMaterial('surface', textures, { asphalt: true }) : surfaceMat;
  let cornerMat = null;
  // An end shared with another way of the same kind continues the road; any other
  // end is free (dead end or T junction) and fades out.
  const ends = lines.flatMap(l => [l.points[0], l.points[l.points.length - 1]].map(p => ({ p, kind: l.kind })));
  const continued = (line, p) => ends.filter(e => e.kind === line.kind && Math.hypot(e.p[0] - p[0], e.p[1] - p[1]) < 1).length > 1;
  // Trodden ground of the yard mask (R dirt, G gravel drive, A paving drive) under the verge.
  const bareAt = (x, z) => { const m = sampleMask(groundMask, x, z); return Math.max(m[0], m[1], m[3] * .8); };
  for (const line of lines) {
    const water = line.kind === 'water';
    for (let i = 1; i < line.points.length; i++) exclusions.push({ a: line.points[i - 1], b: line.points[i], radius: line.width / 2 + (water ? 4 : 3) });
    const main = line.name === 'улица Толстихина';
    const bank = water ? (line.waterway === 'river' ? 4 : 1.6) : line.foot ? .6 : season.summer ? (main ? 2 : 1.5) : 1.9;
    const fadeLen = Math.max(3, line.width * .8);
    const geo = ribbonGeometry(line.points, line.width, bank, ground, {
      water, columns: water ? 12 : line.foot ? 6 : 16, lift: water ? .14 : .1,
      fadeStart: continued(line, line.points[0]) ? 0 : fadeLen,
      fadeEnd: continued(line, line.points[line.points.length - 1]) ? 0 : fadeLen,
      walk: main && season.summer ? chainageRange(line.points, walkway) : null,
      bare: main && season.summer && groundMask ? bareAt : null,
    });
    if (!geo) continue;
    const name = `${water ? line.waterway : line.highway} ${line.name || ''}`.trim();
    // The main street lane draws after the other tracks, so a joining dirt road ends at its edge.
    const layers = water ? [[iceMat, -4]] : main ? [[mainBankMat, -3], [mainSurfaceMat, -1.5]] : [[bankMat, -3], [surfaceMat, -2]];
    for (const [material, order] of layers) {
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      mesh.name = `${name} (${material.name})`;
      group.add(mesh);
    }
    // Observed asphalt mouth of a joining road (alignWayEnd): its last metres up to the main
    // street lane are the same worn asphalt, fading into the track further out.
    if (season.summer && !water && line.asphaltEndM > 0) {
      const tail = polylineTail(line.points, line.asphaltEndM);
      // Drawn after the main lane, so its brown curb fringe does not cross the mouth; it fades out
      // over the last metres inside the main lane.
      const mouth = ribbonGeometry(tail, Math.max(line.width, line.asphaltWidthM), bank, ground, { columns: 20, lift: .1, fadeStart: Math.min(10, line.asphaltEndM / 2), fadeEnd: 4 });
      if (mouth) {
        const mesh = new THREE.Mesh(mouth, mainSurfaceMat);
        mesh.receiveShadow = true;
        mesh.renderOrder = -1.4;
        mesh.name = `${name} asphalt mouth`;
        group.add(mesh);
      }
      // Rounded corner beside the mouth (junctionMouth.corner): asphalt right up to its curb.
      if (line.asphaltCorner) {
        const fill = cornerFill(line.asphaltCorner);
        const geo2 = ribbonGeometry(fill.pts, fill.width, .6, ground, { columns: 16, lift: .1, fadeStart: 2, fadeEnd: 2 });
        if (geo2) {
          cornerMat ??= roadMaterial('surface', textures, { asphalt: true, oneSided: true });
          const mesh = new THREE.Mesh(geo2, cornerMat);
          mesh.receiveShadow = true;
          mesh.renderOrder = -1.35;
          mesh.name = `${name} asphalt corner`;
          group.add(mesh);
        }
      }
    }
  }
  group.name = 'OSM winter roads and Ivolga waterways';
  return { group, exclusions, lines };
}
