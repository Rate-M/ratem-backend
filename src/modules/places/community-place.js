const rateLimit = require('express-rate-limit');
const { searchAddress } = require('./address-search');

const addressLookup = [rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Hiciste varias búsquedas. Intenta de nuevo en un minuto.' },
}), async (req, res) => {
  const address = typeof req.body?.address === 'string' ? req.body.address.trim().replace(/\s+/g, ' ') : '';
  if (address.length < 5 || address.length > 200) {
    return res.status(400).json({ message: 'Escribe una dirección con calle y ciudad.' });
  }
  try {
    return res.json({ results: await searchAddress(address) });
  } catch {
    return res.status(503).json({ message: 'La búsqueda de direcciones está temporalmente ocupada. Intenta de nuevo.' });
  }
}];

function parseCommunityPlace(body) {
  const { name, category, address, hours = '', latitude, longitude } = body ?? {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 ||
    !['cafe', 'parque', 'restaurante'].includes(category) ||
    typeof address !== 'string' || !address.trim() || address.trim().length > 200 ||
    typeof hours !== 'string' || hours.trim().length > 100 ||
    !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    return null;
  }
  return {
    name: name.trim(), category, address: address.trim(), hours: hours.trim(),
    location: { type: 'Point', coordinates: [longitude, latitude] },
    source: 'community',
  };
}

module.exports = { addressLookup, parseCommunityPlace };
