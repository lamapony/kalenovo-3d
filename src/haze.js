// Haze sits in the lowest layer of air: from the street every ray runs through all of it
// (the measured 1/1800 summer density), from a balloon 300 m up the rays drop through it
// steeply. The Yandex balloon panoramas show the village and woods 1-3 km off crisp and dark,
// only the far ranges hazed. Density blends geometrically from fogDensity at the ground to
// fogAloft at 250 m above the ground under the camera (pure, tested).
export function hazeDensity(look, heightAboveGround) {
  if (!look.fogAloft) return look.fogDensity;
  const t = Math.min(1, Math.max(0, (heightAboveGround - 20) / 230)), k = t * t * (3 - 2 * t);
  return look.fogDensity * (look.fogAloft / look.fogDensity) ** k;
}

// Share of the aerial in-scatter at a distance d (m), as the fog node of atmosphere.js computes it
// (without the valley mist and the DEM edge): exponential, or by a power of the optical depth where
// the look sets fogPower (the winter afternoon: the woods 1 to 3 km off crisp, the far ranges hazed).
export function aerialAmount(look, d, density = look.fogDensity) {
  const depth = d * density;
  return 1 - Math.exp(-(look.fogPower ? depth ** look.fogPower : depth));
}
