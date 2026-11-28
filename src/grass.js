// Dry winter grass tufts poking through the snow along fences, roadsides and house plinths.
// Instanced per chunk, hidden beyond ~170 m, with a TSL wind sway (no onBeforeCompile).
import * as THREE from 'three/webgpu';
import { vec3, float, mix, sin, cos, time, positionLocal, positionGeometry, attribute, hash, instanceIndex, color, smoothstep, normalViewGeometry } from 'three/tsl';
import { randomGenerator } from './geo.js';
import { inRect, fencePoint } from './village/plan.js';
import { season } from './season.js';

const CHUNK = 120, VISIBLE = 175;

// A tussock: many arched blades, upright in the middle and drooping at the rim, so a clump reads
// as a soft mound of grass instead of a star of spikes. sward: lower and wider, for the summer
// verge mat (reads as continuous grass).
function tuftGeometry(seed, sward = false) {
  const random = randomGenerator(seed), pos = [], nor = [], idx = [];
  const blades = sward ? 18 + Math.floor(random() * 5) : 20 + Math.floor(random() * 6);
  for (let b = 0; b < blades; b++) {
    const a = random() * Math.PI * 2, rim = Math.sqrt(random());
    const h = (sward ? .16 + random() * .16 : .26 + random() * .3) * (1 - rim * .4);
    const w = sward ? .013 + random() * .008 : .015 + random() * .01;
    const lean = .12 + rim * .75 + random() * .15, dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    const r0 = rim * (sward ? .28 : .1), base = pos.length / 3;
    // Sward blades are a few cm on screen: two segments are enough there.
    const levels = sward ? [[0, w], [.5, w * .75], [1, 0]] : [[0, w], [.35, w * .9], [.7, w * .6], [1, 0]];
    for (const [t, ww] of levels) {
      // Arch: the blade climbs, then bends over and droops toward its tip.
      const off = r0 + lean * h * t * (.4 + .6 * t), y = h * t * (1 - lean * .5 * t * t);
      if (ww > 0) {
        pos.push(dx * off + px * ww, y, dz * off + pz * ww, dx * off - px * ww, y, dz * off - pz * ww);
        nor.push(0, 1, 0, 0, 1, 0);
      } else { pos.push(dx * off, y, dz * off); nor.push(0, 1, 0); }
    }
    if (sward) idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
    else idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 5, base + 2, base + 5, base + 4, base + 4, base + 5, base + 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

// Summer steppe weeds (vertex-coloured): a tall grass clump with seed heads, and мордовник
// (blue globe thistle): stiff stems with spiny leaves and steel-blue globe heads.
function weedGeometry(seed, thistle) {
  const random = randomGenerator(seed), pos = [], nor = [], col = [], idx = [];
  const blade = (dx, dz, h, w, lean, c0, c1) => {
    const px = -dz, pz = dx, base = pos.length / 3;
    for (const [t, ww] of [[0, w], [.55, w * .7], [1, w * .25]]) {
      const off = lean * h * t * t, y = h * t;
      pos.push(dx * off + px * ww, y, dz * off + pz * ww, dx * off - px * ww, y, dz * off - pz * ww);
      nor.push(0, 1, 0, 0, 1, 0);
      const c = c0.map((v, k) => v + (c1[k] - v) * t); col.push(...c, ...c);
    }
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 5, base + 2, base + 5, base + 4);
  };
  // Leaf: a diamond (base, two shoulders, tip) leaning out and drooping, lit from above.
  const leaf = (x, y, z, a, len, wid, droop, c0, c1) => {
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx, base = pos.length / 3;
    const sx = x + dx * len * .45, sz = z + dz * len * .45, sy = y + len * (.12 - droop * .1);
    const tip = [x + dx * len, y - droop * len * .45, z + dz * len];
    pos.push(x, y, z, sx + px * wid, sy, sz + pz * wid, sx - px * wid, sy, sz - pz * wid, ...tip);
    for (let i = 0; i < 4; i++) nor.push(0, 1, 0);
    col.push(...c0, ...c1, ...c1, ...c1.map(v => v * 1.1));
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2);
  };
  if (!thistle) {
    // Rank weeds along fences and verges (the street imagery: dense leafy dark-green clumps,
    // wormwood/nettle height, not bare spikes): leafy stems plus a few seeding grass stalks.
    const stems = 4 + Math.floor(random() * 3);
    for (let k = 0; k < stems; k++) {
      const a = random() * Math.PI * 2, h = .4 + random() * .4, r = .04 + random() * .1;
      const bx = Math.cos(a) * r, bz = Math.sin(a) * r, tx = bx * 1.8, tz = bz * 1.8;
      blade(Math.cos(a), Math.sin(a), h, .007, .05, [.12, .17, .06], [.2, .27, .1]);
      const pairs = 4 + Math.floor(random() * 3);
      for (let l = 0; l < pairs; l++) {
        const t = .12 + .82 * l / pairs, s = 1 - t * .55, la = random() * Math.PI * 2;
        const x = bx + (tx - bx) * t, z = bz + (tz - bz) * t, y = h * t;
        const dark = [.07 + random() * .03, .12 + random() * .04, .035], lite = [.13 + random() * .05, .21 + random() * .06, .07];
        leaf(x, y, z, la, (.17 + random() * .1) * s, (.055 + random() * .03) * s, .3 + random() * .5, dark, lite);
        leaf(x, y, z, la + Math.PI + (random() - .5) * .6, (.17 + random() * .1) * s, (.055 + random() * .03) * s, .3 + random() * .5, dark, lite);
      }
    }
    const stalks = 3 + Math.floor(random() * 3);
    for (let b = 0; b < stalks; b++) {
      const a = random() * Math.PI * 2;
      blade(Math.cos(a), Math.sin(a), .6 + random() * .45, .01, .15 + random() * .25, [.16, .2, .07], random() < .5 ? [.6, .55, .32] : [.38, .44, .2]);
    }
  } else {
    const stems = 3 + Math.floor(random() * 2);
    for (let k = 0; k < stems; k++) {
      const a = random() * Math.PI * 2, h = .55 + random() * .4, lx = Math.cos(a) * .08, lz = Math.sin(a) * .08;
      blade(Math.cos(a), Math.sin(a), h, .008, .05, [.3, .36, .3], [.45, .5, .45]);
      // Spiny leaves near the base.
      for (let l = 0; l < 2; l++) { const b = a + (l - .5) * 1.4; blade(Math.cos(b), Math.sin(b), .22 + random() * .1, .035, .9, [.25, .32, .24], [.5, .56, .48]); }
      // Globe head: a low-poly ball of blue.
      const g = new THREE.IcosahedronGeometry(.038 + random() * .012, 0), gp = g.attributes.position, base = pos.length / 3;
      const hx = lx * h * .6, hz = lz * h * .6;
      for (let i = 0; i < gp.count; i++) {
        const x = gp.getX(i), y = gp.getY(i), z = gp.getZ(i), l = Math.hypot(x, y, z);
        pos.push(hx + x, h + y, hz + z); nor.push(x / l, y / l, z / l); col.push(.22, .33, .62);
      }
      for (let i = 0; i < gp.count; i++) idx.push(base + i);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

function grassMaterial(weeds = false, sward = false) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 1 });
  const h = positionGeometry.y;
  const variation = hash(instanceIndex).mul(.35).add(.8);
  m.colorNode = weeds ? attribute('color', 'vec3').mul(variation) : sward ? mix(color('#355220'), color('#78993f'), smoothstep(0, .22, h)).mul(variation) : (season.summer ? mix(color('#3a5420'), color('#86a04a'), smoothstep(0, .3, h)) : mix(color('#4d4130'), color('#cdb67f'), smoothstep(0, .45, h))).mul(variation);
  // DoubleSide would flip the normal of back faces downward and leave half the blades black
  // (the 'dark spikes'); every face keeps the geometry normal (up), lit like the ground.
  m.normalNode = normalViewGeometry;
  const phase = attribute('phase', 'float');
  const gust = sin(time.mul(.55).add(phase.mul(.35))).mul(.5).add(.5);
  const sway = sin(time.mul(1.9).add(phase)).mul(.06).add(gust.mul(.09));
  const bend = h.mul(h).mul(weeds ? 1.2 : 4);
  m.positionNode = positionLocal.add(vec3(sway.mul(bend), float(0), cos(time.mul(1.3).add(phase.mul(1.7))).mul(.03).mul(bend)));
  m.name = 'dry grass (wind)';
  return m;
}

export function createGrass({ plots, buildings, ground, lines = [], nearPath }) {
  const random = randomGenerator(4401), items = [];
  const blocked = (x, z) => buildings.some(r => Math.abs(r.x - x) < 14 && Math.abs(r.z - z) < 14 && inRect(x, z, r, .15));
  const push = (x, z, s = 1, sward = false) => { items.push({ x, z, y: ground(x, z), s: s * (.7 + random() * .6), a: random() * 6.28, sward }); };
  // Summer: tall steppe grass and мордовник along fences, verges and field edges.
  const weeds = [];
  const pushWeed = (x, z, thistleChance = .25) => { if (season.summer && !blocked(x, z)) weeds.push({ x, z, y: ground(x, z), s: .8 + random() * .5, a: random() * 6.28, thistle: random() < thistleChance }); };
  // Along fences, both sides, skipping gates.
  for (const plot of plots) for (const f of plot.fences) {
    const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1, nx = -dz / len, nz = dx / len;
    for (let d = f.t0; d < f.t1; d += .55 + random() * .6) {
      if (f.gates.some(g => Math.abs(g.t - d) < g.width / 2 + .3)) continue;
      if (random() < .35) continue;
      const [x, z] = fencePoint(f, d), side = random() < .5 ? -1 : 1, off = .12 + random() * .45;
      const px = x + nx * off * side, pz = z + nz * off * side;
      if (!blocked(px, pz)) push(px, pz);
      if (random() < .45) pushWeed(px + nx * .25 * side, pz + nz * .25 * side, .3);
    }
  }
  // Roadsides: on and just beyond the snow berms.
  for (const line of lines) {
    if (line.kind !== 'road') continue;
    for (let i = 1; i < line.points.length; i++) {
      const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i], len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let d = 0; d < len; d += .9 + random() * 1.2) {
        if (random() < .4) continue;
        const side = random() < .5 ? -1 : 1, off = line.width / 2 + .9 + random() * 2.6;
        const x = ax + (bx - ax) * d / len + nx * off * side, z = az + (bz - az) * d / len + nz * off * side;
        if (!blocked(x, z)) push(x, z, 1.1);
        if (random() < .5) pushWeed(x + nx * side * (1 + random() * 3), z + nz * side * (1 + random() * 3), .2);
      }
    }
  }
  // Summer main street: a continuous band of tall grass and weeds along the road side of the
  // street fences, and a dense sward of tufts over the verge (the street imagery shows grass
  // from the track to the boards, rank along the fences). Gates and drives stay clear.
  if (season.summer) {
    const gates = [];
    for (const plot of plots) for (const f of plot.fences) for (const g of f.gates) {
      const [x, z] = fencePoint(f, g.t); gates.push([x, z, g.width / 2 + 1.2]);
    }
    const atGate = (x, z) => gates.some(([gx, gz, r]) => Math.abs(gx - x) < r + 4 && Math.abs(gz - z) < r + 4 && Math.hypot(gx - x, gz - z) < r + 2.5);
    for (const plot of plots) {
      if (!plot.passport) continue;
      for (const f of plot.fences) {
        if (f.role === 'side' || f.role === 'back' || f.role === 'return') continue;
        const dx = f.b[0] - f.a[0], dz = f.b[1] - f.a[1], len = Math.hypot(dx, dz) || 1;
        for (let d = f.t0; d < f.t1; d += .5 + random() * .4) {
          if (f.gates.some(g => Math.abs(g.t - d) < g.width / 2 + .4)) continue;
          const [x, z] = fencePoint(f, d);
          for (const side of [-1, 1]) {
            const off = .15 + random() * .7, px = x - dz / len * off * side, pz = z + dx / len * off * side;
            if (random() < .3) pushWeed(px, pz, .06); else if (!blocked(px, pz)) push(px, pz, 1.05 + random() * .4);
          }
        }
      }
    }
    for (const line of lines) {
      if (line.kind !== 'road' || line.name !== 'улица Толстихина') continue;
      for (let i = 1; i < line.points.length; i++) {
        const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i], len = Math.hypot(bx - ax, bz - az) || 1;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        for (let d = 0; d < len; d += .17 + random() * .14) {
          const side = random() < .5 ? -1 : 1, off = line.width / 2 + .3 + random() ** 1.2 * 4.5;
          const x = ax + (bx - ax) * d / len + nx * off * side, z = az + (bz - az) * d / len + nz * off * side;
          if (atGate(x, z) || blocked(x, z)) continue;
          if (random() < .03) pushWeed(x, z, .06); else push(x, z, .65 + random() * .4, true);
        }
      }
    }
  }
  // Tall grass and мордовник patches in the field behind the main-street plots.
  for (const plot of plots) {
    if (!season.summer || !plot.passport || !plot.frame || plot.zBack === undefined) continue;
    for (let lx = plot.s0; lx < plot.s1; lx += 3 + random() * 5) {
      if (random() > .5) continue;
      const lz = plot.zBack - 1 - random() * 22, [cx, cz] = plot.frame.world(lx, lz);
      for (let k = 0; k < 4 + random() * 8; k++) pushWeed(cx + (random() - .5) * 3.5, cz + (random() - .5) * 3.5, .18);
    }
  }
  // Around plinths and outbuilding corners.
  for (const r of buildings) {
    const c = Math.cos(r.angle), s = Math.sin(r.angle), n = Math.ceil((r.w + r.d) / 2.2);
    for (let k = 0; k < n; k++) {
      if (random() < .45) continue;
      const t = random() * 2 - 1, edge = Math.floor(random() * 4), m = .25 + random() * .5;
      const u = edge < 2 ? t * r.w / 2 : (edge === 2 ? 1 : -1) * (r.w / 2 + m);
      const v = edge < 2 ? (edge === 0 ? 1 : -1) * (r.d / 2 + m) : t * r.d / 2;
      const x = r.x + u * c - v * s, z = r.z + u * s + v * c;
      if (!blocked(x, z) && !(nearPath && nearPath(x, z, -2.6))) push(x, z, .9);
    }
  }
  const chunks = new Map();
  for (const it of weeds) it.weed = true;
  for (const it of [...items, ...weeds]) {
    const key = `${Math.floor(it.x / CHUNK)},${Math.floor(it.z / CHUNK)}`;
    let l = chunks.get(key); if (!l) chunks.set(key, l = []); l.push(it);
  }
  const material = grassMaterial(), variants = [11, 23, 37].map(v => tuftGeometry(v));
  const swardMat = grassMaterial(false, true), swardVariants = [13, 29].map(v => tuftGeometry(v, true));
  const weedMat = grassMaterial(true), tall = [weedGeometry(51, false)], thistles = [weedGeometry(71, true)];
  const group = new THREE.Group(), dummy = new THREE.Object3D();
  for (const [key, list] of chunks) {
    const [cx, cz] = key.split(',').map(Number), centre = new THREE.Vector3((cx + .5) * CHUNK, 0, (cz + .5) * CHUNK);
    const holder = new THREE.Group();
    const tufts = list.filter(it => !it.weed && !it.sward), swardList = list.filter(it => it.sward), tallList = list.filter(it => it.weed && !it.thistle), thistleList = list.filter(it => it.thistle);
    const sets = [[variants, tufts, material], [swardVariants, swardList, swardMat], [tall, tallList, weedMat], [thistles, thistleList, weedMat]];
    for (const [vars, items2, mat] of sets) vars.forEach((geo, vi) => {
      const sub = items2.filter((_, i) => i % vars.length === vi);
      if (!sub.length) return;
      const g = geo.clone(), phase = new Float32Array(sub.length);
      const mesh = new THREE.InstancedMesh(g, mat, sub.length);
      sub.forEach((it, i) => {
        dummy.position.set(it.x - centre.x, it.y - .04, it.z - centre.z); dummy.rotation.set(0, it.a, 0); dummy.scale.setScalar(it.s); dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix); phase[i] = it.x * .21 + it.z * .13 + (i % 7) * .4;
      });
      g.setAttribute('phase', new THREE.InstancedBufferAttribute(phase, 1));
      mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); mesh.receiveShadow = true;
      holder.add(mesh);
    });
    const lod = new THREE.LOD(); lod.position.copy(centre);
    lod.addLevel(holder, 0); lod.addLevel(new THREE.Object3D(), VISIBLE);
    group.add(lod);
  }
  group.name = `${items.length} grass tufts, ${weeds.length} tall weeds / мордовник`;
  return group;
}
