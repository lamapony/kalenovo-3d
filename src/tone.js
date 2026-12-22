// Tone mapping per look (pure). The winter afternoon uses AgX: a photographer exposes snow one
// to one and a half stops over middle grey and lets the shoulder hold it. Under ACES at the old
// exposure the snow sat on the steep part of the curve: its shade fell to ink (L 36..45 against
// 65..76 in photos) and its sunlit highlights turned pink. AgX keeps the snow's highlights
// neutral and its shade open; sunset, night and summer keep ACES and their old values.
// Tone-mapper input = radiance x exposure x TONE_SCALE (three's ACES divides exposure by 0.6).
export const TONE_SCALE = { aces: 1 / .6, agx: 1, neutral: 1 };

// The tone mapper of a look: ?tm= (comparison switch) wins, else the look's own, else ACES.
export function toneMappingOf(look, override = null) {
  const tm = override ?? look?.toneMapping ?? 'aces';
  return TONE_SCALE[tm] ? tm : 'aces';
}

// Renderer exposure for a look under tone mapper tm: the look's exposure is set for its own tone
// mapper, and a ?tm= override keeps the same tone-mapper input (a fair comparison).
export function rendererExposure(look, tm = toneMappingOf(look)) {
  const own = toneMappingOf(look);
  return (look?.exposure ?? 1) * TONE_SCALE[own] / TONE_SCALE[tm];
}

// ACES-equivalent exposure: the exposure that gives the same tone-mapper input under ACES.
// Everything tuned in tone-mapper units (snow fill knee, glass room daylight, coat scale) takes it.
export function acesExposure(look, tm = toneMappingOf(look)) {
  return rendererExposure(look, tm) * TONE_SCALE[tm] * .6;
}
