// Encodes the near Float32 heightmap (data/heightmap-513.f32, not shipped) as the uint16
// row-delta file the walk loads (public/data/heightmap-513.u16, src/heightfield.js), and writes
// its file name and `encoding` into public/data/dem-info.json. Max height error step / 2 (~1.9 mm).
// Usage: node tools/encode-heightmap.mjs [data/heightmap-513.f32] [public/data]
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { encodeRowDelta, parseHeightmap } from '../src/heightfield.js';

const [source = 'data/heightmap-513.f32', out = 'public/data'] = process.argv.slice(2);
const infoFile = join(out, 'dem-info.json');
const info = JSON.parse(readFileSync(infoFile, 'utf8'));
const n = info.near.gridSize, raw = readFileSync(source);
const heights = parseHeightmap(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), n);
const { buffer, encoding } = encodeRowDelta(heights, n);
const decoded = parseHeightmap(buffer, n, encoding);
let worst = 0;
for (let i = 0; i < heights.length; i++) worst = Math.max(worst, Math.abs(decoded[i] - heights[i]));
const file = basename(source).replace(/\.f32$/, '.u16');
writeFileSync(join(out, file), Buffer.from(buffer));
info.near = { ...info.near, file, source: `data/${basename(source)} (Float32, not shipped)`, encoding };
writeFileSync(infoFile, JSON.stringify(info, null, 1));
console.log(`${file}: ${buffer.byteLength} bytes, step ${(encoding.step * 1000).toFixed(2)} mm, max error ${(worst * 1000).toFixed(2)} mm`);
