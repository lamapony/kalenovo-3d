// Tree card pictures (pure drawing on any 2D canvas context, no three.js) and a mip chain that
// keeps each level's covered share (alpha-tested strokes neither vanish far off nor swell).
//
// Sizes are in texels of the card the picture lands on (src/forest.js, src/forestStands.js):
//   spruce spray 1024 x 512 on a card of about 1.2 m: 1.2 mm a texel, needles 1.5..2.5 cm;
//   pine shoots 1024 x 512 on a card of about 1.2 m: needles 5..7 cm in brushes on the shoot tips;
//   birch twigs 1024 x 1024 on a card of about 2.4 m: 2.3 mm a texel, twigs .3..0.9 m, 1..1.5 px.
// Strokes are collected per colour bucket and stroked once (thousands of needles in a few calls).

// Stroke buckets: buckets[k] is an array of segments x0, y0, x1, y1 drawn with style k.
function strokeAll(g, buckets, styles, width) {
  g.lineCap = 'round';
  for (let k = 0; k < buckets.length; k++) {
    const s = buckets[k];
    if (!s.length) continue;
    g.strokeStyle = styles[k]; g.lineWidth = typeof width === 'function' ? width(k) : width;
    g.beginPath();
    for (let i = 0; i < s.length; i += 4) { g.moveTo(s[i], s[i + 1]); g.lineTo(s[i + 2], s[i + 3]); }
    g.stroke();
  }
}

// Spruce: the flat spray of a bough. A stem along u (left to right), 14..18 side twigs on each side
// at 45..60 degrees forward, the longest at a third of the stem, each with 2..5 shorter twigs of its
// own; needles 1.5..2.5 cm close on both sides of every twig. Sky between the side twigs.
export function drawSpruce(g, W, H, random) {
  const k = W / 1024; // texel scale (512 wide on the phone)
  const needles = [[], [], [], []], wood = [[], []];
  const NEEDLE = 15 * k, GAP = 2.6 * k;
  const twig = (x0, y0, a, len, bucket) => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const x1 = x0 + ca * len, y1 = y0 + sa * len;
    wood[bucket].push(x0, y0, x1, y1);
    for (let d = GAP; d < len; d += GAP * (.8 + random() * .4)) {
      const px = x0 + ca * d, py = y0 + sa * d, taper = 1 - .45 * (d / len) ** 2;
      for (const s of [-1, 1]) {
        const na = a + s * (.95 + random() * .35), nl = NEEDLE * (.75 + random() * .5) * taper;
        needles[(random() * 4) | 0].push(px, py, px + Math.cos(na) * nl, py + Math.sin(na) * nl);
      }
    }
    // Needles round the tip.
    for (let i = 0; i < 3; i++) { const na = a + (i - 1) * .5; needles[(random() * 4) | 0].push(x1, y1, x1 + Math.cos(na) * NEEDLE * .7, y1 + Math.sin(na) * NEEDLE * .7); }
  };
  const x0 = 30 * k, x1 = W - 40 * k, yc = H * .5, L = x1 - x0;
  wood[0].push(x0, yc, x1, yc + 6 * k);
  twig(x1 - 8 * k, yc + 6 * k, 0, 36 * k, 1);
  const per = 14 + Math.floor(random() * 5);
  for (const side of [-1, 1]) for (let i = 0; i < per; i++) {
    const t = (i + .3 + random() * .5) / per, px = x0 + L * t, py = yc + 6 * k * t;
    // Longest at a third of the stem, short at the base and the tip; reach limited by the card.
    const env = t < 1 / 3 ? .45 + .55 * t * 3 : 1 - .75 * (t - 1 / 3) * 1.5;
    const len = Math.min(H * .46, 250 * k * env * (.8 + random() * .35));
    const a = side * (.8 + random() * .25); // 45..60 degrees forward
    twig(px, py, a, len, 1);
    // 2..5 shorter twigs of its own, forward again.
    const subs = 2 + Math.floor(random() * 4);
    for (let j = 0; j < subs; j++) {
      const f = .2 + .6 * (j + random() * .6) / subs, sx = px + Math.cos(a) * len * f, sy = py + Math.sin(a) * len * f;
      const sa = a + (random() < .5 ? -1 : 1) * (.7 + random() * .25) * (j % 2 ? 1 : -1);
      twig(sx, sy, sa, len * (.28 + random() * .2) * (1 - f * .5), 1);
    }
  }
  strokeAll(g, needles, ['rgb(52,92,48)', 'rgb(64,108,58)', 'rgb(44,80,44)', 'rgb(76,118,66)'], 1.7 * k);
  strokeAll(g, wood, ['rgb(84,62,44)', 'rgb(70,56,42)'], i => (i ? 1.6 : 4) * k);
}

// Scots pine: 7..9 shoots fork from the stem and turn up (towards v = 1, the card's upper edge),
// each with a round brush of 5..7 cm needles on its last 15..25 cm and bare wood behind it.
export function drawPine(g, W, H, random) {
  const k = W / 1024, MM = 1024 / 1200 * k; // texels per mm (card about 1.2 m)
  const needles = [[], [], [], []], wood = [];
  const x0 = 24 * k, yc = H * .55, x1 = W * .62;
  wood.push(x0, yc, x1, yc - 10 * k);
  const shoots = 7 + Math.floor(random() * 3);
  for (let i = 0; i < shoots; i++) {
    const t = .25 + .75 * (i + random() * .5) / shoots, sx = x0 + (x1 - x0) * t, sy = yc - 10 * k * t;
    const side = i % 2 ? -1 : 1, a0 = side * (.5 + random() * .4) * (1 - t * .3);
    const len = (230 + random() * 170) * MM; // 23..40 cm shoot
    // A shoot bends toward up (-y in canvas = v up) along its length.
    let px = sx, py = sy, a = a0;
    const steps = 6, pts = [];
    for (let s = 0; s < steps; s++) {
      a += (-Math.PI / 2 * .35 - a) * .18;
      const nx = px + Math.cos(a) * len / steps, ny = py + Math.sin(a) * len / steps;
      wood.push(px, py, nx, ny); pts.push([nx, ny, a]);
      px = nx; py = ny;
    }
    // Brush on the last 15..25 cm: needles from points along it, 5..7 cm long, all round.
    const brush = (150 + random() * 100) * MM, from = len - brush;
    for (let s = 0; s < 60; s++) {
      const f = (from + random() * brush) / len, idx = Math.min(steps - 1, Math.floor(f * steps)), [bx, by, ba] = pts[idx];
      const back = (1 - (f * steps - idx)) * len / steps, cx = bx - Math.cos(ba) * back, cy = by - Math.sin(ba) * back;
      for (let n = 0; n < 4; n++) {
        const na = ba + (random() - .5) * Math.PI * 1.7, nl = (50 + random() * 20) * MM * (.55 + .45 * Math.abs(Math.sin(na - ba)));
        needles[(random() * 4) | 0].push(cx, cy, cx + Math.cos(na) * nl, cy + Math.sin(na) * nl);
      }
    }
    // The leading tip: a tight upright tuft.
    for (let n = 0; n < 14; n++) { const na = a + (random() - .5) * 1.4, nl = 55 * MM; needles[(random() * 4) | 0].push(px, py, px + Math.cos(na) * nl, py + Math.sin(na) * nl); }
  }
  strokeAll(g, [wood], ['rgb(96,72,52)'], 3.2 * k);
  strokeAll(g, needles, ['rgb(58,96,52)', 'rgb(70,110,60)', 'rgb(48,84,46)', 'rgb(84,120,70)'], 1.8 * k);
}

// Birch: R = shade of the wood, G = snow, A = coverage (data, as the old twig texture); u < 1/16
// solid wood for tubes. A thin limb from the bottom centre (v = 0, where the card sits on its
// branch) up, and from it 120..200 nearly straight twigs of .3..0.9 m hanging in a soft curve,
// 1..1.5 px wide, paler towards the tip (higher R).
export function drawBirch(g, S, random) {
  const k = S / 1024, PX = 1024 / 2400 * k; // texels per mm (card about 2.4 m)
  g.fillStyle = 'rgb(255,0,0)'; g.fillRect(0, 0, Math.ceil(S / 16), S);
  const shades = [[], [], [], []], limb = [];
  // The limb: from the bottom centre (canvas y = S) up, leaning a little.
  const lx0 = S * .56, ly0 = S - 2, lx1 = S * .5, ly1 = S * .08;
  const steps = 10, pts = [];
  let px = lx0, py = ly0;
  for (let s = 1; s <= steps; s++) {
    const f = s / steps, nx = lx0 + (lx1 - lx0) * f + Math.sin(f * 5 + random()) * 6 * k, ny = ly0 + (ly1 - ly0) * f;
    limb.push(px, py, nx, ny); pts.push([nx, ny]); px = nx; py = ny;
  }
  const n = 170 + Math.floor(random() * 30);
  for (let i = 0; i < n; i++) {
    const f = .1 + .9 * random(), fi = f * steps - 1, i0 = Math.max(0, Math.floor(fi)), i1 = Math.min(steps - 1, i0 + 1), w = Math.max(0, fi - i0);
    const bx = pts[i0][0] + (pts[i1][0] - pts[i0][0]) * w, by = pts[i0][1] + (pts[i1][1] - pts[i0][1]) * w;
    const len = (300 + random() * 600) * PX * (1 - f * .35), side = random() < .5 ? -1 : 1;
    // Leaves the limb up and out, then hangs: the angle turns down along the twig (soft curve),
    // on its own side of the limb.
    let a = -Math.PI / 2 + side * (.45 + random() * .75), x = bx, y = by;
    const down = side > 0 ? Math.PI / 2 : -Math.PI * 1.5, segs = 7;
    for (let s = 0; s < segs; s++) {
      if (s > 0) a += (down - a) * (.09 + random() * .06) + (random() - .5) * .05;
      const nx = x + Math.cos(a) * len / segs, ny = y + Math.sin(a) * len / segs;
      const pale = Math.min(3, (s / segs * 3.6) | 0);
      shades[pale].push(x, y, nx, ny);
      // Short spurs hanging off the twig.
      if (s > 1 && random() < .55) {
        const sa = a + (random() - .5) * .9 + .3 * Math.sign(down - a), sl = len * (.08 + random() * .1);
        shades[Math.min(3, pale + 1)].push(nx, ny, nx + Math.cos(sa) * sl, ny + Math.sin(sa) * sl + sl * .3);
      }
      x = nx; y = ny;
    }
  }
  strokeAll(g, [limb], ['rgb(150,0,0)'], 3 * k);
  strokeAll(g, shades, ['rgb(150,0,0)', 'rgb(180,0,0)', 'rgb(210,0,0)', 'rgb(240,0,0)'], 1.4 * k);
}

// Share of texels whose alpha (0..255, RGBA data) is at or above the threshold (0..1).
export function coveredShare(data, threshold) {
  const t = threshold * 255;
  let c = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] >= t) c++;
  return c / (data.length / 4);
}

// The next mip level (half size, box filter): colour weighted by alpha (no dark fringes from
// empty texels), alpha the plain mean.
export function halve(src, w, h) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, gg = 0, b = 0, a = 0, n = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const sx = Math.min(w - 1, x * 2 + dx), sy = Math.min(h - 1, y * 2 + dy), i = (sy * w + sx) * 4, al = src[i + 3] + 1;
      r += src[i] * al; gg += src[i + 1] * al; b += src[i + 2] * al; a += src[i + 3]; n += al;
    }
    const o = (y * W + x) * 4;
    out[o] = r / n; out[o + 1] = gg / n; out[o + 2] = b / n; out[o + 3] = a / 4;
  }
  return { data: out, width: W, height: H };
}

// Scales a level's alpha (in place) so that its covered share at the threshold matches `share`.
export function matchCoverage(data, threshold, share) {
  if (share <= 0) return 1;
  // Alpha histogram: the share above any scaled threshold is a sum over 256 bins.
  const hist = new Uint32Array(256), n = data.length / 4;
  for (let i = 3; i < data.length; i += 4) hist[data[i]]++;
  const count = s => { const t = Math.ceil(threshold * 255 / s - 1e-9); let c = 0; for (let a = Math.max(0, t); a < 256; a++) c += hist[a]; return c / n; };
  let lo, hi;
  if (count(1) < share) { hi = 2; while (count(hi) < share && hi < 256) hi *= 2; lo = hi / 2; for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (count(m) < share) lo = m; else hi = m; } }
  else { lo = .5; while (count(lo) > share && lo > 1 / 256) lo /= 2; hi = lo * 2; for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (count(m) > share) hi = m; else lo = m; } }
  const s = Math.abs(count(lo) - share) < Math.abs(count(hi) - share) ? lo : hi;
  for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, Math.round(data[i] * s));
  return s;
}

// The whole chain from level 0 (RGBA, rows bottom-up as uploaded): every level keeps level 0's
// covered share at the threshold. -> [{ data, width, height }] starting with level 0.
export function coverageMips(data, width, height, threshold) {
  const share = coveredShare(data, threshold), out = [{ data, width, height }];
  let cur = out[0];
  while (cur.width > 1 || cur.height > 1) {
    const next = halve(cur.data, cur.width, cur.height);
    matchCoverage(next.data, threshold, share);
    out.push(next); cur = next;
  }
  return out;
}

// Horse hair locks (mane, forelock, tail, winter fringe: animals/mesh.js horseHair): LOCKS locks
// side by side, each W / LOCKS x H, the root at the top (row 0), the tip at the bottom. A lock:
// 70..110 hairs from a closed root, gently curved, running together into 4..8 tips (.8..1 of the card)
// length, a few single hairs beside it; each hair's tone .6..1.5 of the mean, light and dark side
// by side. RGB: tone / HAIR_TONE_SCALE (grey), alpha the coverage. Returns the hair count per lock.
export const HAIR_LOCKS = 4;
export const HAIR_TONE_SCALE = 1.6;
export function drawHairLocks(g, W, H, random) {
  const lw = W / HAIR_LOCKS, k = lw / 256, TONES = 6, counts = [];
  const tone = t => Math.round(255 * (.6 + .9 * t / (TONES - 1)) / HAIR_TONE_SCALE);
  const styles = [];
  for (let w = 0; w < 3; w++) for (let t = 0; t < TONES; t++) styles.push(`rgb(${tone(t)},${tone(t)},${tone(t)})`);
  const buckets = styles.map(() => []);
  const width = b => [4.2, 2.8, 1.6][Math.floor(b / TONES)] * k;
  for (let L = 0; L < HAIR_LOCKS; L++) {
    const x0 = L * lw, tipsN = 4 + Math.floor(random() * 5);
    const bend = (random() - .5) * .25 * lw;
    const tips = Array.from({ length: tipsN }, (_, i) => ({
      x: x0 + lw * (.2 + .6 * (i + .2 + random() * .6) / tipsN),
      y: H * (.8 + .19 * random()),
    }));
    const hair = (sx, ex, ey, wob, single) => {
      // Quadratic-ish curve: root sx at the top, a bow, ending at (ex, ey); tone per hair.
      const t0 = Math.floor(random() * TONES), seg = 14;
      let px = sx, py = 0;
      for (let s = 1; s <= seg; s++) {
        const u = s / seg, mix = u * u * (3 - 2 * u);
        // Kept 8 texels inside the lock's own column (the mips never mix two locks).
        const x = Math.min(x0 + lw - 8 * k, Math.max(x0 + 8 * k, sx + (ex - sx) * mix + Math.sin(u * Math.PI) * (bend + wob)));
        const y = ey * u;
        const wc = single ? 2 : u < .55 ? 0 : u < .85 ? 1 : 2;
        buckets[wc * TONES + t0].push(px, py, x, y);
        px = x; py = y;
      }
    };
    const n = 70 + Math.floor(random() * 41);
    for (let i = 0; i < n; i++) {
      const tip = tips[Math.floor(random() * tipsN)];
      // Closed at the root: roots spread over the middle .7 of the lock, hairs fan into a tip.
      const sx = x0 + lw * (.15 + .7 * (i + random()) / n);
      hair(sx, tip.x + (random() - .5) * 6 * k, tip.y * (.93 + .07 * random()), (random() - .5) * 10 * k, false);
    }
    const singles = 3 + Math.floor(random() * 3);
    for (let i = 0; i < singles; i++) {
      const sx = x0 + lw * (.1 + .8 * random());
      hair(sx, sx + (random() - .5) * lw * .5, H * (.5 + .45 * random()), (random() - .5) * 20 * k, true);
    }
    counts.push(n);
  }
  strokeAll(g, buckets, styles, width);
  return counts;
}

// Winter coat tile of the horse (animals/mesh.js horseCoatTexture): COAT_TILE metres (across x along
// the hair) on W x H texels, seamless on all sides (every write wraps). Locks of 4..7 hairs of
// 3..4.5 cm that run together into a tip, 3..5 mm wide at the root, in rows 2 cm apart and
// overlapping like shingles (tips over the roots of the row below: rows drawn from the last up).
// Hair runs towards increasing row index (the texture's +v). Pure, no DOM: -> RGBA bytes,
//   R light: the factor on the coat colour / COAT_SCALE (plush: gaps .85, hairs .9 at the root to
//   1.15 at the tip, no dark root line),
//   G height for the normal (0 in the gaps, rising from root to tip),
//   B the lock's tone / COAT_SCALE,
// R and B rescaled so their mean is exactly 1 / COAT_SCALE (the coat keeps its colour far off).
export const COAT_TILE = Object.freeze([.5, .25]);
export const COAT_SCALE = 1.6;
export function drawCoatTile(W, H, random) {
  const steps = coatTileSteps(W, H, random);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}
// The same drawing 8 locks a step (a generator: the game draws it over a few frames).
export function* coatTileSteps(W, H, random) {
  const k = W / COAT_TILE[0] / 1000; // texels a millimetre
  const R = new Float32Array(W * H).fill(.85), G = new Float32Array(W * H), B = new Float32Array(W * H).fill(1);
  const spacing = 20 * k, rows = Math.max(2, Math.round(H / spacing)), dy = H / rows;
  let hairs = 0, drawn = 0;
  for (let row = rows - 1; row >= 0; row--) {
    const locks = [];
    for (let x = random() * 10 * k; x < W; x += (3 + random() * 3) * k) locks.push(x);
    // Shuffle so neighbours overlap in no fixed order (no row of equal teeth).
    for (let i = locks.length - 1; i > 0; i--) { const j = (random() * (i + 1)) | 0; [locks[i], locks[j]] = [locks[j], locks[i]]; }
    for (const lx of locks) {
      const ly = row * dy + (random() - .5) * dy * .8;
      const len = (30 + random() * 15) * k, wide = (3 + random() * 2) * k;
      const lean = (random() - .5) * .35, tone = .85 + random() * .3, bend = (random() - .5) * 6 * k;
      const tx = lx + lean * len, ty = ly + len;
      const n = 4 + ((random() * 4) | 0);
      hairs += n;
      if (++drawn % 8 === 0) yield drawn;
      for (let h = 0; h < n; h++) {
        const rx = lx + (random() - .5) * wide, ry = ly + random() * 3 * k;
        const hl = .8 + random() * .2, own = .94 + random() * .12;
        const ex = tx + (random() - .5) * 2 * k, ey = ly + (ty - ly) * hl;
        const steps = Math.ceil(Math.hypot(ex - rx, ey - ry)), ax = ex - rx, ay = ey - ry;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps, x = rx + ax * t + 4 * t * (1 - t) * bend, y = ry + ay * t;
          let xi = Math.floor(x);
          const fx = x - xi, light = (.9 + .25 * t) * own, ht = .3 + .7 * t;
          let yi = Math.round(y) % H;
          if (yi < 0) yi += H;
          xi %= W;
          if (xi < 0) xi += W;
          const row = yi * W, i0 = row + xi, i1 = row + (xi + 1 === W ? 0 : xi + 1), f0 = 1 - fx;
          R[i0] += (light - R[i0]) * f0; G[i0] += (ht - G[i0]) * f0; B[i0] += (tone - B[i0]) * f0;
          R[i1] += (light - R[i1]) * fx; G[i1] += (ht - G[i1]) * fx; B[i1] += (tone - B[i1]) * fx;
        }
      }
    }
  }
  let mr = 0, mb = 0;
  for (let i = 0; i < W * H; i++) { mr += R[i]; mb += B[i]; }
  mr /= W * H; mb /= W * H;
  const out = new Uint8Array(W * H * 4), q = 255 / COAT_SCALE;
  for (let i = 0; i < W * H; i++) {
    out[i * 4] = Math.min(255, Math.round(R[i] / mr * q));
    out[i * 4 + 1] = Math.round(G[i] * 255);
    out[i * 4 + 2] = Math.min(255, Math.round(B[i] / mb * q));
    out[i * 4 + 3] = 255;
  }
  return { data: out, hairs };
}

// Mip chain of an opaque tile: the plain box mean of each 2 x 2 (keeps the mean on every level, so
// the contrast fades with distance and nothing flickers). -> [{ data, width, height }] from level 0.
export function meanMips(data, width, height) {
  const out = [{ data, width, height }];
  let cur = out[0];
  while (cur.width > 1 || cur.height > 1) {
    const W = Math.max(1, cur.width >> 1), H = Math.max(1, cur.height >> 1);
    cur = { data: halveMean(cur.data, cur.width, cur.height, new Uint8Array(W * H * 4)), width: W, height: H };
    out.push(cur);
  }
  return out;
}
// One mean mip step of RGBA bytes w x h into dst (half size).
export function halveMean(src, w, h, dst) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), sx = w > 1 ? 4 : 0, sy = h > 1 ? w * 4 : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = ((y * 2) * w + x * 2) * 4, b = a + sx, c = a + sy, d = c + sx, o = (y * W + x) * 4;
    const r = (x + 2 * y + 1) & 3; // rounding dithered over the texels (no drift of the mean down the chain)
    for (let k = 0; k < 4; k++) dst[o + k] = (src[a + k] + src[b + k] + src[c + k] + src[d + k] + r) >> 2;
  }
  return dst;
}
