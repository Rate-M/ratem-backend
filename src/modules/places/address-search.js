const cache = new Map();
const cacheDurationMs = 10 * 60 * 1000;

async function searchAddress(address) {
  const key = address.toLocaleLowerCase('es');
  const cached = cache.get(key);
  if (cached?.expiresAt > Date.now()) return cached.results;

  const url = new URL(process.env.PHOTON_SEARCH_URL || 'https://photon.komoot.io/api/');
  url.search = new URLSearchParams({ q: address, limit: '5' }).toString();
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'RateAndRated/1.0 (+https://rateandrated.com)' },
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw new Error('Address search failed');

  const { features } = await response.json();
  const results = [];
  for (const feature of features) {
    if (feature.geometry?.type !== 'Point') continue;
    const [longitude, latitude] = feature.geometry.coordinates ?? [];
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) continue;

    const { name, street, housenumber, city, district, county, state, country } = feature.properties ?? {};
    const streetAddress = [street, housenumber].filter(Boolean).join(' ');
    const label = [...new Set([name, streetAddress, district, city || county, state, country].filter(Boolean))].join(', ');
    if (label && !results.some((result) => result.latitude === latitude && result.longitude === longitude)) {
      results.push({ label, latitude, longitude });
    }
  }

  if (cache.size >= 250) cache.delete(cache.keys().next().value);
  cache.set(key, { results, expiresAt: Date.now() + cacheDurationMs });
  return results;
}

module.exports = { searchAddress };
