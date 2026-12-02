// Data downloads, started by the small entry chunk (src/entry.js) before the app chunks
// (three.js, terrain, village) are fetched and parsed; main.js picks up the same promises.
const pending = new Map();

export function fetchData(file, type = 'json') {
  const key = `${type}:${file}`;
  if (!pending.has(key)) {
    const request = fetch(`${import.meta.env.BASE_URL}data/${file}`).then(response => {
      if (!response.ok) throw new Error(`Could not load ${file} (${response.status}).`);
      return type === 'binary' ? response.arrayBuffer() : response.json();
    });
    request.catch(() => {}); // reported where main.js awaits it
    pending.set(key, request);
  }
  return pending.get(key);
}

export const DATA_FILES = [
  ['meta.json'], ['dem-info.json'],
  ['heightmap-513.f32', 'binary'], ['heightmap-far-7500m-257.f32', 'binary'],
  ['osm.geojson'], ['buildings-gba.geojson'],
];
