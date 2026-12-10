// URL switches: ?webgl=1 forces the WebGL2 backend, ?quality=low|high (default high, low on
// narrow touch screens),
// ?debug=1 shows the stats overlay, ?tod=afternoon|sunset|night picks the
// time of day, ?view=street|bird a named screenshot camera, ?nohud=1 hides
// every overlay, ?tm=agx swaps ACES for AgX tone mapping,
// ?season=summer swaps the first snow for a hazy August day (no snow on roofs,
// no falling snow, grass and dry dirt roads; default stays first snow),
// ?fov=deg sets the vertical camera field of view (default 64),
// ?life=0 turns the live layer off (on by default everywhere),
// ?player=dog|walker picks who walks: the dog (third person) by default, the human walker
// (first person) with ?player=walker, with ?life=0 (no live layer, so no dog) and with the
// inspection cameras ?cam= and ?view= unless ?player=dog is given,
// ?dogModel=procedural draws the procedural player dog instead of the Blender glb,
// ?lifeDebug=lanes draws the lane graph of the live layer (works with ?life=0 too; other values off),
// ?capture=1 renders frame by frame on a virtual clock driven by window.__capture (src/capture.js; videos).
// Inspection camera: ?cam=x,z,yawDeg,pitchDeg,heightAboveGround in local metres, or
// ?cam=ll:lat,lon,yaw,pitch,height in degrees, where yaw may be N or S to look
// perpendicular to улица Толстихина at its north or south side (street imagery framing);
// ?cam=ll:lat,lon,N|S,pitch,height,yawOffset adds a heading bias (degrees, + turns right).
// Pure so it can be unit tested.
export const TODS = ['afternoon', 'sunset', 'night'];
export const VIEWS = ['street', 'bird'];
export const SEASONS = ['winter', 'summer'];
export const LIFE_DEBUG = ['lanes'];
export const PLAYERS = ['dog', 'walker'];

// Whether the dog is the one walking (main.js controls, the help panel and the B chip):
// the live layer is on, the player is the dog, and no named ?view= preset (a ?cam= point keeps it).
export function dogPlays(params) {
  return params.life === 1 && params.player === 'dog' && Boolean(params.camera || !params.view);
}

// Whether the start screen waits for the player dog's Blender model (prefetch.js, main.js):
// the dog plays and ?dogModel=procedural is not given.
export function dogModelPreload(params) {
  return dogPlays(params) && params.dogModel !== 'procedural';
}

function parseCamera(raw) {
  if (!raw) return null;
  if (raw.startsWith('ll:')) {
    const parts = raw.slice(3).split(',');
    const lat = Number(parts[0]), lon = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const side = ['N', 'S'].includes((parts[2] || '').toUpperCase()) ? parts[2].toUpperCase() : null;
    const yaw = side ? null : Number(parts[2] ?? 0);
    const pitch = Number(parts[3] ?? 0), height = Number(parts[4] ?? 1.7);
    if (!side && !Number.isFinite(yaw)) return null;
    if (!Number.isFinite(pitch) || !Number.isFinite(height)) return null;
    // Optional 6th field with N|S: heading bias in degrees (positive turns right), for
    // per-photo corrections on top of the perpendicular framing.
    const yawOffset = Number(parts[5]);
    if (side && parts[5] !== undefined && Number.isFinite(yawOffset)) return { lat, lon, side, yaw, pitch, height, yawOffset };
    return { lat, lon, side, yaw, pitch, height };
  }
  const cam = raw.split(',').map(Number);
  return cam.length >= 2 && cam.every(Number.isFinite)
    ? { x: cam[0], z: cam[1], yaw: cam[2] ?? 0, pitch: cam[3] ?? 0, height: cam[4] ?? 1.7 }
    : null;
}

// Default quality when ?quality is not given: low on narrow touch screens (coarse primary
// pointer and the shorter screen side at most 820 CSS px, i.e. phones and small tablets).
export function defaultQuality({ coarse = false, screenMin = Infinity } = {}) {
  return coarse && screenMin <= 820 ? 'low' : 'high';
}

// env: { coarse, screenMin } from the browser (main.js), so this stays pure.
export function parseParams(search = '', env = {}) {
  const query = new URLSearchParams(search);
  const flag = name => ['1', 'true', 'yes', ''].includes(query.get(name) ?? 'no');
  const quality = ['low', 'high'].includes(query.get('quality')) ? query.get('quality') : defaultQuality(env);
  const camera = parseCamera(query.get('cam') || '');
  const tod = TODS.includes(query.get('tod')) ? query.get('tod') : 'afternoon';
  const view = VIEWS.includes(query.get('view')) ? query.get('view') : null;
  // Tone mapping comparison switch: ?tm=agx (ACES is the default look).
  const toneMapping = query.get('tm') === 'agx' ? 'agx' : 'aces';
  const season = SEASONS.includes(query.get('season')) ? query.get('season') : 'winter';
  const fovRaw = Number(query.get('fov'));
  const fov = query.has('fov') && Number.isFinite(fovRaw) && fovRaw >= 10 && fovRaw <= 120 ? fovRaw : null;
  const binary = (name, fallback) => ['0', '1'].includes(query.get(name)) ? Number(query.get(name)) : fallback;
  const number = name => {
    const raw = query.get(name);
    return raw !== null && raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
  };
  // The live layer is on by default on every device; ?life=0 (or false, no, off) turns it off.
  const life = ['0', 'false', 'no', 'off'].includes((query.get('life') ?? '').toLowerCase()) ? 0 : 1;
  // The dog by default; the walker with ?life=0 and with an inspection camera (?cam=, ?view=).
  const player = PLAYERS.includes(query.get('player')) ? query.get('player')
    : life === 1 && !camera && !view ? 'dog' : 'walker';
  const density = number('lifeDensity'), seed = number('lifeSeed'), freeze = number('lifeFreeze');
  const lifeDensity = density === null ? 1 : Math.max(0, Math.min(2, density));
  const lifeSeed = Number.isInteger(seed) ? seed : 1;
  const lifeFreeze = freeze !== null && freeze >= 0 ? freeze : null;
  const sound = binary('sound', 1);
  const lifeDebug = LIFE_DEBUG.includes(query.get('lifeDebug')) ? query.get('lifeDebug') : null;
  const dogModel = query.get('dogModel') === 'procedural' ? 'procedural' : 'glb';
  return { forceWebGL: flag('webgl'), quality, debug: flag('debug'), camera, tod, view, nohud: flag('nohud'), toneMapping, season, fov, life, player, lifeDensity, lifeSeed, lifeFreeze, sound, lifeDebug, dogModel, capture: flag('capture') };
}
