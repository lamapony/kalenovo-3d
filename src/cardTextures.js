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

// Spruce: the end of a bough, seen from above, base at u = 0 (left), tip at u = 1. A hidden axis
// that wanders a little; twigs of .12..0.45 m leave it on each side on their own (3..9 cm apart by
// chance, 25..70 degrees forward, no mirror), bend a little and carry twigs of the second order
// that overlap; every twig is a dark core of needle mass under a fringe of needles 1.5..2.5 cm
// standing out over its edges, so the inner two thirds close (no gap over 2 cm) and only the
// outer third frays into single twig ends. Darker towards the base and the axis, a few brown old
// twigs. Pure: -> { needles: [[x0, y0, x1, y1, ...] per colour], cores, wood } in texels of W x H.
export const SPRUCE_NEEDLES = ['rgb(30,46,38)', 'rgb(38,56,44)', 'rgb(48,66,50)', 'rgb(58,76,56)', 'rgb(66,70,46)', 'rgb(78,64,44)'];
export const SPRUCE_CORES = ['rgb(16,24,20)', 'rgb(24,34,28)'];
export function spruceStrokes(W, H, random) {
  const MM = W / 1200; // texels per mm (card about 1.2 m x 0.6 m)
  const needles = SPRUCE_NEEDLES.map(() => []), cores = [[], []], wood = [], twigs = [];
  const NEEDLE = 20 * MM;
  // One twig: a bent line from (x, y) at angle a, length len; shade 0..3 (dark .. light), old: brown.
  const twig = (x, y, a, len, shade, old, order) => {
    const segs = Math.max(2, Math.round(len / (60 * MM))), bend = (random() - .5) * .5 / segs;
    const pts = [[x, y]];
    for (let s = 0; s < segs; s++) { a += bend + (random() - .5) * .12; x += Math.cos(a) * len / segs; y += Math.sin(a) * len / segs; pts.push([x, y]); }
    for (let s = 0; s < segs; s++) {
      const [ax, ay] = pts[s], [bx, by] = pts[s + 1];
      wood.push(ax, ay, bx, by);
      // The needle mass under the fringe: wide near the base, thinner to the tip.
      const taper = 1 - .5 * (s + 1) / segs;
      cores[order ? 1 : 0].push(ax, ay, bx, by, NEEDLE * (order > 1 ? 1.2 : 1.7) * taper);
      const ca = (bx - ax), sa = (by - ay), sl = Math.hypot(ca, sa) || 1, dir = Math.atan2(sa, ca);
      for (let d = 0; d < sl; d += 2.4 * MM * (.8 + random() * .4)) {
        const px = ax + ca / sl * d, py = ay + sa / sl * d, f = (s + d / sl) / segs;
        for (const side of [-1, 1]) {
          const na = dir + side * (.75 + random() * .55), nl = NEEDLE * (.75 + random() * .5) * (1 - .3 * f);
          const c = old ? 5 : Math.min(4, Math.max(0, shade + Math.round(f * 1.6 + random() * 1.4 - .7)));
          needles[c].push(px, py, px + Math.cos(na) * nl, py + Math.sin(na) * nl);
        }
      }
    }
    for (let i = 0; i < 4; i++) { const na = a + (i - 1.5) * .4; needles[old ? 5 : Math.min(4, shade + 1)].push(x, y, x + Math.cos(na) * NEEDLE * .75, y + Math.sin(na) * NEEDLE * .75); }
    twigs.push({ pts, len, order });
    return pts;
  };
  // The axis: from the base to 92 % of the card, wandering a little.
  const x0 = 10 * MM, x1 = W - 30 * MM, steps = 8, axis = [];
  let ay = H * (.47 + random() * .06), slope = (random() - .5) * .08;
  for (let s = 0; s <= steps; s++) { axis.push([x0 + (x1 - x0) * s / steps, ay]); slope += (random() - .5) * .06; ay += slope * (x1 - x0) / steps; }
  const at = t => { const fi = Math.min(steps - 1e-6, t * steps), i = Math.floor(fi), w = fi - i; return [axis[i][0] + (axis[i + 1][0] - axis[i][0]) * w, axis[i][1] + (axis[i + 1][1] - axis[i][1]) * w]; };
  twig(...at(.0), 0, (x1 - x0), 1, false, 1);
  const L = x1 - x0, half = H / 2 - NEEDLE * 1.2;
  for (const side of [-1, 1]) {
    for (let d = 15 * MM + random() * 40 * MM; d < L - 25 * MM; d += (30 + random() * 45) * MM) {
      const t = d / L, [px, py] = at(t);
      // Longest at .3..0.55 of the axis, short at the base and the tip.
      const env = t < .4 ? .45 + .55 * t / .4 : 1 - .8 * ((t - .4) / .6) ** 1.3;
      const a = side * (25 + random() * 45) * Math.PI / 180;
      const len = Math.min(half / Math.max(.4, Math.sin(Math.abs(a))), (120 + random() * 330) * MM * env + 40 * MM);
      const old = random() < .03;
      const pts = twig(px, py, a, len, 1 + Math.floor(random() * 2), old, 0);
      // Second order: 2..5 twigs off it on both sides, forward, overlapping the next twigs.
      const subs = 3 + Math.floor(random() * 4);
      for (let j = 0; j < subs; j++) {
        const f = .1 + .75 * (j + random()) / subs, i = Math.min(pts.length - 2, Math.floor(f * (pts.length - 1)));
        const [sx, sy] = pts[i], [tx, ty] = pts[i + 1], dir = Math.atan2(ty - sy, tx - sx);
        const sa = dir + (j % 2 ? -1 : 1) * (random() < .2 ? -1 : 1) * (.45 + random() * .55);
        const sl = len * (.3 + random() * .3) * (1 - f * .4);
        const sp = twig(sx, sy, sa, sl, 2, random() < .02, 1);
        // Third order on the longer ones, back towards the gaps.
        if (sl > 90 * MM) { const [qx, qy] = sp[1], q = sa + (random() < .5 ? -1 : 1) * (.6 + random() * .4); twig(qx, qy, q, sl * (.35 + random() * .25), 2, false, 2); }
      }
    }
  }
  return { needles, cores, wood, twigs };
}
// Snow drawn on the spruce twigs (the same twigs as spruceStrokes, its own stream): cushions of
// 3..8 cm overlapping along each twig from its base to about .75 of its length, the last 3..5 cm
// of every twig free, ragged (each cushion two or three round lumps). -> [{ x, y, r }] lumps in
// texels, the first of each cushion its middle. Pure.
export const SPRUCE_SNOW = { cushion: [30, 60], to: .75, free: [30, 50], shade: .72, keep: .5 };
export function spruceSnowLumps(W, H, random, snowRandom) {
  const MM = W / 1200, { twigs } = spruceStrokes(W, H, random), lumps = [];
  for (const { pts, len, order } of twigs) {
    if (order > 1 && snowRandom() < .5) continue;
    const end = Math.min(len * SPRUCE_SNOW.to, len - (SPRUCE_SNOW.free[0] + snowRandom() * (SPRUCE_SNOW.free[1] - SPRUCE_SNOW.free[0])) * MM);
    const segs = pts.length - 1, at = d => {
      const f = Math.min(segs - 1e-6, d / len * segs), i = Math.floor(f), w = f - i;
      return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * w, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * w];
    };
    for (let d = 0; d < end;) {
      const size = (SPRUCE_SNOW.cushion[0] + snowRandom() * (SPRUCE_SNOW.cushion[1] - SPRUCE_SNOW.cushion[0])) * MM * (order ? .8 : 1);
      // The cushion may not reach past the free end.
      const r = Math.min(size / 2, (end - d) * .9 + 4 * MM), [cx, cy] = at(d + r * .5);
      if (snowRandom() < SPRUCE_SNOW.keep) {
        lumps.push({ x: cx, y: cy, r, mid: true });
        const extra = 1 + Math.floor(snowRandom() * 2);
        for (let k = 0; k < extra; k++) {
          const a = snowRandom() * Math.PI * 2, o = r * (.3 + snowRandom() * .4);
          lumps.push({ x: cx + Math.cos(a) * o, y: cy + Math.sin(a) * o, r: r * (.45 + snowRandom() * .3), mid: false });
        }
      }
      d += size * (.55 + snowRandom() * .3);
    }
  }
  return lumps;
}
// The snow picture: R coverage, G shade (1 at the top of a lump .. SPRUCE_SNOW.shade at its rim).
export function drawSpruceSnow(g, W, H, random, snowRandom) {
  g.fillStyle = 'rgb(0,0,0)'; g.fillRect(0, 0, W, H);
  const lo = Math.round(255 * SPRUCE_SNOW.shade);
  for (const { x, y, r } of spruceSnowLumps(W, H, random, snowRandom)) {
    // Light above (upper left of the lump), grey-blue below.
    const grad = g.createRadialGradient(x - r * .25, y - r * .3, r * .1, x, y, r);
    grad.addColorStop(0, 'rgb(255,255,0)'); grad.addColorStop(1, `rgb(255,${lo},0)`);
    g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
}
// Share of a visible spruce texel that is snow (forest.js mirrors it with nodes): the snow's own
// coverage r over what is opaque there (needles a or snow), times how much the face takes snow k
// (face up x the bough's amount, eased in from .45 to .75). No threshold on the texture, so the far
// mip levels keep the mean snow coverage instead of losing the small cushions.
export function snowShare(r, a, k) {
  const t = Math.min(1, Math.max(0, (k - .45) / .3));
  return Math.min(1, r / Math.max(a, r, .05)) * t * t * (3 - 2 * t);
}
// Mip levels that keep the mean (a plain box filter).
export function meanMips(data, width, height) {
  const out = [{ data, width, height }];
  let cur = out[0];
  while (cur.width > 1 || cur.height > 1) { cur = halve(cur.data, cur.width, cur.height); out.push(cur); }
  return out;
}
export function drawSpruce(g, W, H, random) {
  const { needles, cores, wood } = spruceStrokes(W, H, random), MM = W / 1200;
  g.lineCap = 'round';
  cores.forEach((c, k) => {
    g.strokeStyle = SPRUCE_CORES[k];
    for (let i = 0; i < c.length; i += 5) { g.lineWidth = c[i + 4]; g.beginPath(); g.moveTo(c[i], c[i + 1]); g.lineTo(c[i + 2], c[i + 3]); g.stroke(); }
  });
  strokeAll(g, [wood], ['rgb(40,32,26)'], 2.2 * MM);
  strokeAll(g, needles, SPRUCE_NEEDLES, 1.6 * MM);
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

// Birch: R = shade of the wood, G = snow, A = coverage (data, as the garden twig texture); u < 1/16
// solid wood for tubes. The end of a limb from the bottom centre (v = 0, where the card sits on its
// limb) up: it forks three or four times (each child .6..0.78 of its parent, 15..35 degrees apart,
// the forks at uneven places), and along every piece side twigs leave on both sides at uneven
// distances; fine twigs are dark and only their last 20..50 cm hang (the ends bend down a little).
// Nothing in rows: angles, places and lengths all by chance. Returns the strokes as a list
// ({ strokes, groups }, see strokeLevels) in rows bottom-up, so the mip levels can be drawn again.
export function drawBirch(g, S, random) {
  const k = S / 1024, PX = 1024 / 2400 * k; // texels per mm (card about 2.4 m)
  g.fillStyle = 'rgb(255,0,0)'; g.fillRect(0, 0, Math.ceil(S / 16), S);
  const list = [], groups = [];
  // Canvas rows top-down while drawing (y = S at the base); the list is stored bottom-up.
  const rec = (x0, y0, x1, y1, w, r, group) => list.push({ x0, y0: S - y0, x1, y1: S - y1, w, r, g: 0, group });
  const minX = S / 16 + 4 * k;
  // One piece: from (x, y) at angle a (canvas: -PI/2 is up), length len, width w0 -> w1; pieces of
  // a few segments that turn a little at random, the last part bending down by `hang`.
  const piece = (x, y, a, len, w0, w1, r, group, hang) => {
    const segs = Math.max(2, Math.round(len / (40 * k))), pts = [[x, y]];
    for (let s = 0; s < segs; s++) {
      const f = (s + .5) / segs;
      a += (random() - .5) * .16;
      if (hang && f > 1 - hang) a += Math.atan2(Math.sin(Math.PI / 2 - a), Math.cos(Math.PI / 2 - a)) * .16; // towards down
      const nx = Math.max(minX, Math.min(S - 2, x + Math.cos(a) * len / segs)), ny = Math.max(2, Math.min(S - 2, y + Math.sin(a) * len / segs));
      rec(x, y, nx, ny, w0 + (w1 - w0) * f, r + (240 - r) * f * .6, group);
      x = nx; y = ny; pts.push([x, y]);
    }
    return { pts, a };
  };
  let id = 0;
  const branch = (x, y, a, len, w, depth, parent) => {
    const me = id++;
    groups.push({ id: me, parent, size: w * len });
    const { pts, a: end } = piece(x, y, a, len, w, Math.max(1.2 * k, w * .6), depth ? 120 + depth * 25 : 110, me, depth >= 3 ? .35 : 0);
    // Side twigs on both sides at uneven distances (no rows), short, the tips hanging a little.
    for (let d = len * (.08 + random() * .12); d < len * .92; d += len * (.05 + random() * .095)) {
      const i = Math.min(pts.length - 2, Math.floor(d / len * (pts.length - 1)));
      const [sx, sy] = pts[i], [tx, ty] = pts[i + 1], dir = Math.atan2(ty - sy, tx - sx);
      const side = random() < .5 ? -1 : 1, sl = (100 + random() * 230) * PX * (1 - depth * .1);
      const sid = id++;
      groups.push({ id: sid, parent: me, size: 1.3 * k * sl });
      const tw = piece(sx, sy, dir + side * (.5 + random() * .7), sl, 1.3 * k, 1.2 * k, 190, sid, .45);
      // Its own fine twigs, both sides, by chance.
      for (let q = 0, nq = 1 + Math.floor(random() * 3); q < nq; q++) {
        const j = Math.min(tw.pts.length - 2, Math.floor((.25 + .6 * random()) * (tw.pts.length - 1))), [fx, fy] = tw.pts[j], [gx, gy] = tw.pts[j + 1];
        const fid = id++, fl = sl * (.3 + random() * .25);
        groups.push({ id: fid, parent: sid, size: 1.2 * k * fl });
        piece(fx, fy, Math.atan2(gy - fy, gx - fx) + (random() < .5 ? -1 : 1) * (.5 + random() * .6), fl, 1.2 * k, 1.2 * k, 215, fid, .5);
      }
    }
    if (depth >= 4 || len < 120 * PX) return;
    // Fork at the end (two children) or once more before it (one child from the side).
    const [ex, ey] = pts.at(-1);
    const spread = (15 + random() * 20) * Math.PI / 180, cl = len * (depth ? .6 + random() * .18 : .85 + random() * .15);
    branch(ex, ey, end - spread * (.4 + random() * .6), cl, Math.max(1.3 * k, w * .7), depth + 1, me);
    branch(ex, ey, end + spread * (.4 + random() * .6), cl * (.8 + random() * .2), Math.max(1.3 * k, w * .7), depth + 1, me);
    if (random() < .8) { const [mx, my] = pts[Math.floor(pts.length / 2)]; branch(mx, my, end + (random() < .5 ? -1 : 1) * (.6 + random() * .4), cl * .7, Math.max(1.3 * k, w * .6), depth + 2, me); }
  };
  branch(S * .53, S - 2, -Math.PI / 2 + (random() - .5) * .2, S * (.2 + random() * .05), 1.8 * k, 0, -1);
  // Canvas preview (the texture itself is drawn from the list by strokeLevels).
  g.lineCap = 'round';
  for (const s of list) { g.strokeStyle = `rgb(${Math.round(s.r)},0,0)`; g.lineWidth = s.w; g.beginPath(); g.moveTo(s.x0, S - s.y0); g.lineTo(s.x1, S - s.y1); g.stroke(); }
  return { strokes: list, groups };
}

// Garden twig (winter apple and bird-cherry crowns, village/kit/bareTree.js): a card of about
// 1.1 x 1.1 m, S texels high, the picture on u 1/8..1 (u < 1/16 solid wood for the tubes). One side
// branch 6..8 mm thick from the bottom centre (v = 0, where the card sits on its branch) to the top,
// 14..20 shoots along its whole length at 25..70 degrees, mostly alternating, each with 5..9 twigs of
// 10..32 cm and twiglets; a small kink at every bud and a slow turn up, 2.4..4 mm at the base, 1.5 mm at the tip;
// short fruit spurs; a crumb of snow on the upper side of the flatter ones. Pure: -> { strokes,
// groups } in texels of S with rows bottom-up (y = 0 at the base), for strokeLevels.
export function gardenTwigStrokes(S, random) {
  const MM = S / 1100, x0 = S / 8 + 3, x1 = S - 3, y1 = S - 3;
  const strokes = [], groups = [];
  let cur = -1; // the group a piece grows from (a level keeps a piece only with its parent)
  const inside = (x, y) => x > x0 && x < x1 && y > 2 && y < y1;
  // A piece of wood from (x, y) along angle a: length l (mm), width w0 -> w1 (mm), a bud every
  // `bud` mm with a small kink; calls onBud(x, y, a, t) at each. Stops at the card edge.
  const wood = (x, y, a, l, w0, w1, bud, kink, shade, onBud, up = 0) => {
    const id = groups.length, parent = cur;
    groups.push({ size: 0, id, parent });
    cur = id;
    let d = 0, n = 0;
    while (d < l - 1e-6) {
      const step = Math.min(l - d, bud * (.75 + random() * .5));
      const nx = x + Math.cos(a) * step * MM, ny = y + Math.sin(a) * step * MM;
      if (!inside(nx, ny)) break;
      const t0 = d / l, t1 = (d + step) / l, w = (w0 + (w1 - w0) * (t0 + t1) / 2) * MM;
      strokes.push({ x0: x, y0: y, x1: nx, y1: ny, w, r: Math.min(255, shade + 50 * t1), g: 0, group: id });
      groups[id].size += w * step * MM;
      // Snow: a crumb on the upper side of a flat piece now and then.
      if (Math.abs(Math.sin(a)) < .55 && w > 1.6 * MM && random() < .22) {
        const f = .3 + random() * .4, cx = x + (nx - x) * f, cy = y + (ny - y) * f + w * .55, cl = (3 + random() * 6) * MM;
        strokes.push({ x0: cx - Math.cos(a) * cl / 2, y0: cy - Math.sin(a) * cl / 2, x1: cx + Math.cos(a) * cl / 2, y1: cy + Math.sin(a) * cl / 2, w: w * .7, r: 255, g: 255, group: id });
      }
      d += step; n++;
      x = nx; y = ny;
      if (onBud) onBud(x, y, a, d / l, n, w0 + (w1 - w0) * d / l);
      a += (random() - .5) * kink;
      // Apple wood turns up towards the light: a little at every bud (up: share of the way).
      if (up) a += Math.atan2(Math.cos(a), Math.sin(a)) * up;
    }
    cur = parent;
    return id;
  };
  // Fruit spur: a stubby 1.5..4 cm side piece with a knob.
  const spur = (x, y, a, side, wp) => {
    const sa = a + side * (1 + random() * .4), l = 15 + random() * 25, w = Math.max(1.5, Math.min(2.6, wp));
    wood(x, y, sa, l, w, Math.min(w, 2.2), l, .2, 150 + random() * 40, null);
  };
  // Twig: buds every 2.5..4 cm; at a bud a spur, or (on longer twigs) a twiglet of its own.
  // Mostly alternating, now and then two on one side; the angle off the parent 25..70 degrees.
  let lastSide = 1;
  const nextSide = () => (lastSide = random() < .75 ? -lastSide : lastSide);
  const twig = (x, y, a, l, wp, depth = 0) => {
    const w0 = Math.max(1.5, Math.min(wp, depth ? 1.8 + random() * .6 : 2.4 + random() * 1.6));
    wood(x, y, a, l, w0, 1.5, 22 + random() * 14, .22, 150 + random() * 50, (bx, by, ba, t, n, w) => {
      if (t > .95) return;
      const side = nextSide();
      if (!depth && l > 100 && t > .12 && random() < .75) twig(bx, by, ba + side * (.45 + random() * .6), l * (.3 + random() * .35) * (1 - t * .5), w, 1);
      else if (random() < .8) spur(bx, by, ba, side, w);
    }, .04);
  };
  const shoot = (x, y, a, l, wp) => {
    const nt = 5 + Math.floor(random() * 5);
    const w0 = Math.min(wp, 3 + random());
    wood(x, y, a, l, w0, 1.6, l / (nt + 1), .2, 140 + random() * 40, (bx, by, ba, t, n, w) => {
      if (t > .98) return;
      const side = nextSide(), ta = ba + side * (.44 + random() * .78);
      twig(bx, by, ta, (100 + random() * 220) * (1 - t * .4), w);
      if (random() < .35) spur(bx, by, ba, -side, w);
    }, .05);
  };
  // The side branch: from the bottom centre up, crooked, a lean of its own.
  const bx = S * (9 / 16) + (random() - .5) * 20 * MM, ns = 14 + Math.floor(random() * 7);
  const len = 1050;
  wood(bx, 3, Math.PI / 2 + (random() - .5) * .25, len, 6 + random() * 2, 3.2, len / (ns + 1), .26, 130, (x, y, a, t, n, w) => {
    if (t > .97) { shoot(x, y, a + (random() - .5) * .3, 120 + random() * 100, w); return; }
    const side = nextSide(), sa = a + side * (.44 + random() * .78);
    // Longest a third up, shorter at the base and the tip; the card edge stops them too.
    const env = t < .33 ? .6 + .4 * t / .33 : 1 - .6 * (t - .33) / .67;
    shoot(x, y, sa, (300 + random() * 340) * env, w);
  }, .03);
  return { strokes, groups };
}

// Minimum stroke width in texels at every level: alpha-tested, a line under about 1.3 texels
// breaks into a row of dashes once bilinear filtering spreads it.
export const MIN_LINE = 1.3;

// Draws the strokes whose groups are kept into an N x N RGBA level (rows bottom-up); the strokes
// are in texels of S. Coverage alpha from the distance to each segment (soft by half a texel), R
// and G premultiplied by it (a shader takes R over A). u < 1/16 solid wood (R 255, A 255).
// target: covered share at alpha >= threshold to keep; groups are tried in order of size, largest
// first, and each is kept when it brings the share closer to the target (none: every group).
export function strokeLevel({ strokes, groups }, S, N, { target = null, threshold = .5, minW = MIN_LINE } = {}) {
  const f = N / S, data = new Uint8Array(N * N * 4), cut = Math.ceil(threshold * 255);
  const strip = Math.ceil(N / 16);
  let covered = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < strip; x++) { const i = (y * N + x) * 4; data[i] = 255; data[i + 3] = 255; covered++; }
  const byGroup = new Map();
  for (const s of strokes) { let l = byGroup.get(s.group); if (!l) byGroup.set(s.group, l = []); l.push(s); }
  // Largest first, a piece never before the one it grows from (its key is at most its parent's).
  const key = new Map();
  for (const g of [...groups].sort((a, b) => a.id - b.id)) key.set(g.id, Math.min(g.size, g.parent >= 0 ? key.get(g.parent) ?? 0 : Infinity));
  const order = [...groups].sort((a, b) => key.get(b.id) - key.get(a.id) || a.id - b.id);
  const undo = [];
  const draw = s => {
    const ax = s.x0 * f, ay = s.y0 * f, bx = s.x1 * f, by = s.y1 * f, hw = Math.max(s.w * f, minW) / 2;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
    const xa = Math.max(0, Math.floor(Math.min(ax, bx) - hw - 1)), xb = Math.min(N - 1, Math.ceil(Math.max(ax, bx) + hw + 1));
    const ya = Math.max(0, Math.floor(Math.min(ay, by) - hw - 1)), yb = Math.min(N - 1, Math.ceil(Math.max(ay, by) + hw + 1));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const px = x + .5, py = y + .5, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
      const ex = px - ax - dx * t, ey = py - ay - dy * t, a = Math.min(1, hw - Math.sqrt(ex * ex + ey * ey) + .5);
      if (a <= 0) continue;
      const A = Math.round(a * 255), i = (y * N + x) * 4;
      if (A <= data[i + 3]) continue;
      undo.push(i, data[i], data[i + 1], data[i + 3]);
      if (data[i + 3] < cut && A >= cut) covered++;
      data[i] = Math.round(s.r * a); data[i + 1] = Math.round(s.g * a); data[i + 3] = A;
    }
  };
  const kept = new Set();
  for (const g of order) {
    if (g.parent >= 0 && !kept.has(g.parent)) continue;
    const before = covered;
    undo.length = 0;
    for (const s of byGroup.get(g.id) ?? []) draw(s);
    if (target !== null && covered / (N * N) > target && covered / (N * N) - target >= target - before / (N * N)) {
      for (let k = undo.length - 4; k >= 0; k -= 4) { const i = undo[k]; data[i] = undo[k + 1]; data[i + 1] = undo[k + 2]; data[i + 3] = undo[k + 3]; }
      covered = before;
    } else kept.add(g.id);
  }
  return { data, width: N, height: N, share: covered / (N * N), kept: kept.size };
}

// The mip chain of a stroke picture: every level down to `stop` texels drawn again from the same
// strokes, lines at least MIN_LINE texels wide, only as many groups (the long and thick first) as
// keep the covered share `share` (level 0's); below that the plain chain (halve + matchCoverage).
// from: the level the chain starts at (S >> from texels; 1 on the phone). level0: a ready level 0.
export function strokeLevels(pic, S, { from = 0, threshold = .5, stop = 32, share = null, level0 = null } = {}) {
  if (!level0 && !from && share === null) level0 = strokeLevel(pic, S, S, { threshold });
  const ref = share ?? (from ? strokeLevel(pic, S, S, { threshold }).share : coveredShare(level0.data, threshold));
  const out = [];
  for (let N = S >> from, l = from; N >= 1; N >>= 1, l++) {
    if (l === from && level0) { out.push(level0); continue; }
    if (N >= stop) { out.push(strokeLevel(pic, S, N, { target: ref, threshold })); continue; }
    const prev = out.at(-1), next = halve(prev.data, prev.width, prev.height);
    matchCoverage(next.data, threshold, ref);
    out.push(next);
  }
  return out;
}

// Garden twig atlas (winter garden crowns, village/kit/bareTree.js cards): two drawings of a card
// about 1.1 x 1.1 m stacked in one S x 2S texture, rows bottom-up: the apple (knotty, a few spurs)
// on v 0..0.5, long straight rods (bird cherry, lilac, the shrubs) on v .5..1; the picture on
// u 1/8..1 (u < 1/16 solid wood for the tubes). Each: one main twig from the bottom centre that
// curves a little, 14..24 side twigs (a third to two thirds of the card long) at 25..40 degrees
// (rods 20..32) bending up to the light, each with 3..6 finer ones; every piece tapers to nothing.
// No snow on the twigs (first snow lies on the branch tubes). Pure: -> { strokes } in texels of S,
// each { x0, y0, x1, y1, w, r, thin }: w the width, r the tip share 0..1 (0 at the card's base wood),
// thin: only drawn into the levels one sees from about 8 m on (twigAtlasLevels). From near every card
// with all its twigs was an even net with a round edge: a feather. So a third to a half of the twigs of
// each order is `thin`, and every piece has a length of its own, so the outline is single tips.
export function gardenTwigAtlas(S, random) {
  const MM = S / 1100, strokes = [];
  const draw = (oy, rods) => {
    const x0 = S / 8 + 4, x1 = S - 4, y0 = oy + 3, y1 = oy + S - 4;
    const inside = (x, y) => x > x0 && x < x1 && y > y0 && y < y1;
    // A piece: from (x, y) along a, l mm, steps of `step` mm, a kink at every step, a turn up of
    // `bend` per mm and a steady curve of `curve` per mm. Cut where it leaves the card; the width
    // then tapers from w0 to nothing over the length actually drawn. onPoint(x, y, a, t, w) per step.
    // fill: the share of the room to the card's edge a piece may take (its own, so no row of ends).
    const piece = (x, y, a, l, w0, step, kink, bend, curve, tip0, tip1, onPoint, fill = .55 + random() * .37) => {
      // Room to the card edge straight ahead (and a little more upwards, where it bends to):
      // the piece ends there tapered, never cut off at the edge.
      const c = Math.cos(a), sn = Math.sin(a), room = Math.min(c > 1e-3 ? (x1 - x) / c : c < -1e-3 ? (x0 - x) / c : Infinity,
        (y1 - y) / Math.max(sn, .35), sn < -1e-3 ? (y0 - y) / sn : Infinity) / MM;
      l = Math.min(l, room * fill);
      const pts = [[x, y, a]], thinning = w0 > 9 ? .8 : .3;
      let d = 0;
      while (d < l - 1e-6) {
        const s = Math.min(l - d, step * (.7 + random() * .6));
        const nx = x + Math.cos(a) * s * MM, ny = y + Math.sin(a) * s * MM;
        if (!inside(nx, ny)) break;
        x = nx; y = ny; d += s;
        a += (random() - .5) * kink + curve * s + Math.atan2(Math.cos(a), Math.sin(a)) * bend * s;
        pts.push([x, y, a]);
      }
      if (pts.length < 2) return;
      const n = pts.length - 1;
      for (let i = 0; i < n; i++) {
        // Width tapers linearly along each segment, to nothing at the piece's end.
        // Branches thin out along their whole length, twigs keep theirs and end in a point.
        const t = (i + .5) / n, wa = w0 * Math.pow(1 - i / n, thinning) * MM, wb = w0 * Math.pow(1 - (i + 1) / n, thinning) * MM;
        strokes.push({ x0: pts[i][0], y0: pts[i][1], x1: pts[i + 1][0], y1: pts[i + 1][1], w: (wa + wb) / 2, wa, wb, r: tip0 + (tip1 - tip0) * t, thin });
      }
      if (onPoint) for (let i = 1; i < n; i++) onPoint(pts[i][0], pts[i][1], pts[i][2], i / n, w0 * Math.pow(1 - i / n, thinning));
    };
    let side = random() < .5 ? 1 : -1, thin = false;
    const deg = Math.PI / 180;
    // Draws f's pieces (and what grows from them) as thin ones if t.
    const as = (t, f) => { const was = thin; thin = was || t; f(); thin = was; };
    // Finer twigs on a side twig: 3..6, alternating, 30..45 degrees off, up to the light.
    // Each finer twig carries 2..4 twiglets (a third order), shorter, at 30..50 degrees.
    const twiglet = (x, y, a, l, w) => piece(x, y, a, l, Math.min(w * .9, 2.6 + random() * .6), rods ? 30 : 16, rods ? .05 : .3,
      rods ? .0008 : .0015, 0, .8, 1, null);
    const fine = (x, y, a, t, w, l) => {
      const nt = rods ? 2 + Math.floor(random() * 2) : 3 + Math.floor(random() * 3);
      let k = 0, ts = random() < .5 ? 1 : -1;
      piece(x, y, a, l, Math.min(w * .6, 5 + random() * 2), rods ? 40 : 22, rods ? .05 : .3, rods ? .0006 : .0012, 0, .55 + t * .2, .9,
        (px, py, pa, u, pw) => {
          if (k >= nt || u < .2 + .6 * k / nt) return;
          k++; ts = -ts;
          as(k > 1, () => twiglet(px, py, pa + ts * (25 + random() * 15) * deg, (rods ? 90 + random() * 90 : 55 + random() * 80) * (1 - .4 * u), pw));
        });
    };
    const sideTwig = (x, y, a, l, w) => {
      const nf = rods ? 4 + Math.floor(random() * 2) : 5 + Math.floor(random() * 2), at = [];
      for (let k = 0; k < nf; k++) at.push(.15 + .7 * (k + .3 + random() * .4) / nf);
      let fs = random() < .5 ? 1 : -1, next = 0, spurs = 0;
      piece(x, y, a, l, w, rods ? 45 : 26, rods ? .06 : .32, rods ? .0005 : .0011, 0, .25, .8, (px, py, pa, t, pw) => {
        if (next < at.length && t >= at[next]) {
          next++; fs = -fs;
          const fl = l * (rods ? .25 + random() * .4 : .18 + random() * .3) * (1 - .3 * t);
          as(next % 2 === 0, () => fine(px, py, pa + fs * (30 + random() * 20) * deg, t, pw, fl));
        } else if (!rods && spurs < 4 && random() < .3) {
          // Apple: a short knotty spur, tapering too.
          spurs++;
          piece(px, py, pa - fs * (55 + random() * 25) * deg, 14 + random() * 16, Math.min(pw, 2.2), 6, .5, 0, 0, .6, .8, null);
        }
      });
    };
    // Main twig: bottom centre, up, a slow curve of its own.
    const ns = 20 + Math.floor(random() * 5), at = [];
    for (let k = 0; k < ns; k++) at.push(.06 + .84 * (k + .25 + random() * .5) / ns);
    let next = 0;
    piece(S * (9 / 16) + (random() - .5) * 30 * MM, y0 + 1, Math.PI / 2 + (random() - .5) * .2, 1060, 26 + random() * 6, rods ? 30 : 18,
      rods ? .03 : .16, 0, (random() - .5) * .0005, 0, .3, (px, py, pa, t, pw) => {
        if (next >= at.length || t < at[next]) return;
        next++; side = -side;
        const off = (rods ? 16 + random() * 20 : 25 + random() * 28) * deg;
        // A quarter to two thirds of the card, a little shorter towards the tip.
        const l = 1100 * (rods ? .32 + random() * .38 : .24 + random() * .42) * (1 - .3 * t);
        as(next % 4 === 1, () => sideTwig(px, py, pa + side * off, l, Math.min(pw * .6, 11 + random() * 5)));
      }, .9);
  };
  draw(0, false);
  draw(S, true);
  return { strokes };
}

// Rasterises atlas strokes into an N x 2N two-channel level (R = tip share, G = coverage, R
// premultiplied by G; rows bottom-up), N = S >> level. True coverage: a line narrower than a texel
// leaves its width as alpha (no least width). u < 1/16 solid wood (R 0, G 255).
export function twigAtlasLevel({ strokes }, S, N) {
  const f = N / S, W = N, H = 2 * N, data = new Uint8Array(W * H * 2);
  const strip = Math.ceil(N / 16);
  for (let y = 0; y < H; y++) for (let x = 0; x < strip; x++) data[(y * W + x) * 2 + 1] = 255;
  for (const s of strokes) {
    const ax = s.x0 * f, ay = s.y0 * f, bx = s.x1 * f, by = s.y1 * f, hwa = (s.wa ?? s.w) * f / 2, hwb = (s.wb ?? s.w) * f / 2;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9, hm = Math.max(hwa, hwb);
    const xa = Math.max(0, Math.floor(Math.min(ax, bx) - hm - 1)), xb = Math.min(W - 1, Math.ceil(Math.max(ax, bx) + hm + 1));
    // A thick base is round: it must not reach into the other drawing's top.
    const row0 = ay < N ? 0 : N;
    const ya = Math.max(row0, Math.floor(Math.min(ay, by) - hm - 1)), yb = Math.min(row0 + N - 1, Math.ceil(Math.max(ay, by) + hm + 1));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const px = x + .5, py = y + .5, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
      const ex = px - ax - dx * t, ey = py - ay - dy * t, d = Math.sqrt(ex * ex + ey * ey), hw = hwa + (hwb - hwa) * t;
      // Under a texel: a tent of the line's width; wider: the width, soft by half a texel.
      const a = hw < .5 ? 2 * hw * Math.max(0, 1 - d) : Math.min(1, hw - d + .5);
      if (a <= 0) continue;
      const A = Math.round(a * 255), i = (y * W + x) * 2;
      if (A <= data[i + 1]) continue;
      data[i] = Math.round(s.r * 255 * a); data[i + 1] = A;
    }
  }
  return { data, width: W, height: H };
}

// The atlas mip chain: level 0 rasterised, every level below the plain box mean (true coverage).
// Two chains, the twigs without the `thin` ones and all of them; ALL_TWIGS is the share of the second by
// level. A level is one pixel per texel at about .83 * 2^level m (900 rows, 60 degrees): lines from near,
// from level 4 (13 m) on the whole net, which is haze there. from: the level the chain starts at.
export const ALL_TWIGS = Object.freeze([0, 0, .15, .55, 1]);
export function twigAtlasLevels(pic, S, { from = 0 } = {}) {
  const chain = strokes => {
    let cur = twigAtlasLevel({ strokes }, S, S);
    const out = [cur];
    while (cur.width > 1 || cur.height > 1) { cur = halveMean(cur.data, cur.width, cur.height, 2); out.push(cur); }
    return out;
  };
  const some = chain(pic.strokes.filter(s => !s.thin)), all = chain(pic.strokes);
  return some.map((l, k) => {
    const w = ALL_TWIGS[Math.min(k, ALL_TWIGS.length - 1)];
    if (w === 0 || w === 1) return w ? all[k] : l;
    return { ...l, data: l.data.map((v, i) => Math.round(v + (all[k].data[i] - v) * w)) };
  }).slice(from);
}

// True-coverage chain (garden twig cards, drawn with alpha to coverage): level 0 drawn with the
// strokes' own widths (no least width), every level below the plain box mean of premultiplied
// RGBA, so a twig a quarter of a texel wide leaves alpha .25 and the mean alpha (the covered
// share) is the same at every level. from: the level the chain starts at (1 on the phone).
export function trueCoverageLevels(pic, S, { from = 0 } = {}) {
  let cur = strokeLevel(pic, S, S, { minW: 0 });
  const out = [cur];
  while (cur.width > 1) { cur = halveMean(cur.data, cur.width, cur.height); out.push(cur); }
  return out.slice(from);
}

// Half size, every channel the plain mean (premultiplied data: the right filter for R, G over A).
export function halveMean(src, w, h, C = 4) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Uint8Array(W * H * C);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * C;
    for (let c = 0; c < C; c++) {
      let s = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += src[((Math.min(h - 1, y * 2 + dy)) * w + Math.min(w - 1, x * 2 + dx)) * C + c];
      out[o + c] = Math.round(s / 4);
    }
  }
  return { data: out, width: W, height: H };
}

// Mean alpha (0..1) of an RGBA level: its true covered share.
export function meanAlpha(data) {
  let s = 0;
  for (let i = 3; i < data.length; i += 4) s += data[i];
  return s / (data.length / 4) / 255;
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
