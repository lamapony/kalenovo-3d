import * as THREE from 'three/webgpu';
import { VERTICAL_EXAGGERATION, createGroundSampler, createMeshGroundSampler, parseHeightmap } from './heightfield.js';
import { createTerrainMaterial } from './terrainMaterial.js';
import { createMounds, moundMeshData } from './mounds.js';

export { VERTICAL_EXAGGERATION, createGroundSampler };
let activeGroundHeight;

export function getGroundHeight(x, z) {
  if (!activeGroundHeight) throw new Error('Terrain must be loaded before sampling ground height.');
  return activeGroundHeight(x, z);
}

// Builds an indexed n x n grid plus a skirt: every perimeter vertex is
// duplicated `skirtDepth` metres lower and joined to the edge, which hides
// hairline gaps between tiles and the far edge of the world.
function gridGeometry(n, positionAt, { keepQuad, skirtDepth }) {
  const ring = [];
  for (let i = 0; i < n - 1; i++) ring.push(i);
  for (let j = 0; j < n - 1; j++) ring.push(j * n + n - 1);
  for (let i = n - 1; i > 0; i--) ring.push((n - 1) * n + i);
  for (let j = n - 1; j > 0; j--) ring.push(j * n);
  const positions = new Float32Array((n * n + ring.length) * 3), p = [0, 0, 0];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    positionAt(i, j, p);
    positions.set(p, (j * n + i) * 3);
  }
  const indices = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    if (keepQuad && !keepQuad(i, j)) continue;
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  // Normals from the surface only, so the skirt does not tilt edge normals
  // (the terrain material reads slope from the normal).
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal.array;
  ring.forEach((top, r) => {
    const k = (n * n + r) * 3;
    positions[k] = positions[top * 3]; positions[k + 1] = positions[top * 3 + 1] - skirtDepth; positions[k + 2] = positions[top * 3 + 2];
    normals[k] = normals[top * 3]; normals[k + 1] = normals[top * 3 + 1]; normals[k + 2] = normals[top * 3 + 2];
    const b = ring[(r + 1) % ring.length], la = n * n + r, lb = n * n + (r + 1) % ring.length;
    // Wound so the skirt faces outward.
    indices.push(top, b, la, b, lb, la);
  });
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

// Copernicus GLO-30 near tile (walkable) plus a far ring that fills the horizon.
export function createTerrain(meta, dem, nearBuffer, farBuffer, { textures, lightDirection, groundMask = null, landMask = null, canopy = null, farCanopy = null, sward = null } = {}) {
  const centerElev = meta.centerElev, ve = VERTICAL_EXAGGERATION;
  const nearN = dem.near.gridSize, nearHalf = dem.near.halfSizeM;
  const near = parseHeightmap(nearBuffer, nearN, dem.near.encoding);
  const dem30 = createGroundSampler({ gridSize: nearN, halfSizeM: nearHalf, centerElev }, near);
  // Pit mounds below the 2013 photo spot (src/mounds.js) ride on top of the DEM ground.
  const mounds = createMounds();
  activeGroundHeight = (x, z) => dem30(x, z) + mounds.liftAt(x, z);
  // The drawn near mesh (its triangles), for meshes that must meet it exactly (verge snow).
  const meshDem = createMeshGroundSampler({ gridSize: nearN, halfSizeM: nearHalf, centerElev }, near);
  const drawnGroundHeight = (x, z) => meshDem(x, z) + mounds.liftAt(x, z);
  const material = createTerrainMaterial(textures, { lightDirection, groundMask, landMask, canopy, sward });
  const group = new THREE.Group();
  group.name = 'Copernicus DEM GLO-30 terrain';

  // The mounds: polar meshes whose rims run under the terrain, with the same ground material
  // (world-projected, so the colour carries across the seam) plus bare earth from their cover.
  const md = { positions: [], cover: [], indices: [] };
  for (const m of mounds.mounds) {
    const d = moundMeshData(m, dem30), base = md.positions.length / 3;
    md.positions.push(...d.positions); md.cover.push(...d.cover); md.indices.push(...d.indices.map(i => i + base));
  }
  const moundGeometry = new THREE.BufferGeometry();
  moundGeometry.setAttribute('position', new THREE.Float32BufferAttribute(md.positions, 3));
  moundGeometry.setAttribute('mound', new THREE.Float32BufferAttribute(md.cover, 1));
  moundGeometry.setIndex(md.indices);
  moundGeometry.computeVertexNormals();
  const moundMesh = new THREE.Mesh(moundGeometry, createTerrainMaterial(textures, { lightDirection, groundMask, landMask, canopy, mound: true, sward }));
  moundMesh.name = 'Pit mounds (2013 photo)';
  moundMesh.receiveShadow = moundMesh.castShadow = true;
  group.add(moundMesh);

  // Near tile: one vertex per DEM sample (7 m spacing). The grid is cubic
  // resampled from 30 m, so a denser mesh would not add real relief.
  const nearStep = nearHalf * 2 / (nearN - 1);
  const nearMesh = new THREE.Mesh(gridGeometry(nearN, (i, j, p) => {
    p[0] = -nearHalf + i * nearStep; p[1] = (near[j * nearN + i] - centerElev) * ve; p[2] = -nearHalf + j * nearStep;
  }, { skirtDepth: 25 }), material);
  nearMesh.receiveShadow = true;
  nearMesh.name = `Near terrain ${nearN} (Copernicus GLO-30)`;
  group.add(nearMesh);

  // Far ring: the coarse grid over +-7.5 km with a hole where the near tile is.
  // Quads that straddle the near edge get their inner vertices moved onto the
  // edge with the near tile's height (minus 0.6 m), so the meshes meet
  // without overlapping (no z-fighting) and without a visible step.
  let far = null, farGround = null;
  if (farBuffer) {
    const n = dem.far.gridSize, half = dem.far.halfSizeM, step = half * 2 / (n - 1);
    far = parseHeightmap(farBuffer, n, dem.far.encoding);
    farGround = createGroundSampler({ gridSize: n, halfSizeM: half, centerElev }, far);
    const inner = new Uint8Array(n * n);
    const geometry = gridGeometry(n, (i, j, p) => {
      let x = -half + i * step, z = -half + j * step, y = (far[j * n + i] - centerElev) * ve;
      if (Math.abs(x) < nearHalf && Math.abs(z) < nearHalf) {
        inner[j * n + i] = 1;
        if (Math.abs(x) > nearHalf - step) x = Math.sign(x) * nearHalf;
        if (Math.abs(z) > nearHalf - step) z = Math.sign(z) * nearHalf;
        y = activeGroundHeight(x, z) - .6;
      }
      p[0] = x; p[1] = y; p[2] = z;
    }, {
      skirtDepth: 400,
      keepQuad: (i, j) => { const a = j * n + i; return !(inner[a] && inner[a + 1] && inner[a + n] && inner[a + n + 1]); },
    });
    const farMesh = new THREE.Mesh(geometry, createTerrainMaterial(textures, { lightDirection, far: true, farCanopy }));
    farMesh.name = `Far terrain ring ${half / 1000} km (Copernicus GLO-30)`;
    farMesh.receiveShadow = true;
    group.add(farMesh);
  }

  // addToNear(geometry): merges an indexed geometry with position and normal (verge snow:
  // village/kit/vergeSnow.js) into the near terrain mesh: its material, no draw call of its own.
  function addToNear(extra) {
    const g = nearMesh.geometry, n0 = g.attributes.position.count, n1 = extra.attributes.position.count;
    const pos = new Float32Array((n0 + n1) * 3), nor = new Float32Array((n0 + n1) * 3);
    pos.set(g.attributes.position.array); pos.set(extra.attributes.position.array, n0 * 3);
    nor.set(g.attributes.normal.array); nor.set(extra.attributes.normal.array, n0 * 3);
    const i0 = g.index.array, i1 = extra.index.array, idx = new Uint32Array(i0.length + i1.length);
    idx.set(i0);
    for (let k = 0; k < i1.length; k++) idx[i0.length + k] = i1[k] + n0;
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    merged.computeBoundingSphere();
    g.dispose();
    nearMesh.geometry = merged;
  }
  // Ground height on the near tile, and on the far ring beyond it (trees of the real forest are
  // planted a little past the tile edge, so the forest does not end in a straight line there).
  const wideGroundHeight = (x, z) => (farGround && (Math.abs(x) > nearHalf || Math.abs(z) > nearHalf) ? farGround(x, z) - .4 : activeGroundHeight(x, z));
  return { mesh: group, getGroundHeight, elevations: near, farElevations: far, mounds, drawnGroundHeight, addToNear, wideGroundHeight };
}
