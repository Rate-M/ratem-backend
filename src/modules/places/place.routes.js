const { Router } = require('express');
const { addressLookup, parseCommunityPlace } = require('./community-place');
const authenticate = require('../../middlewares/auth');
const requireVerification = require('../../middlewares/require-verification');
const Place = require('./place.model');
const { search, details } = require('./place.controller');

const router = Router();

router.use(authenticate, requireVerification);

router.get('/', search);
router.post('/address-search', addressLookup);
router.post('/proposals', async (req, res, next) => {
  try {
    const data = parseCommunityPlace(req.body);
    if (!data) return res.status(400).json({ message: 'Revisa los datos del lugar propuesto' });
    const proposal = await Place.create({ ...data, createdBy: req.user.id });
    return res.status(201).json({ id: proposal._id, status: proposal.status });
  } catch (error) { next(error); }
});

router.get('/community', async (req, res, next) => {
  try {
    const { lat, lng, category } = req.query;
    const valid = (value, limit) => typeof value === 'string' && value.trim() &&
      Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit;
    if (!valid(lat, 90) || !valid(lng, 180) ||
      (category !== undefined && !['cafe', 'parque', 'restaurante'].includes(category))) {
      return res.status(400).json({ message: 'Coordenadas o categoría inválidas' });
    }
    const places = await Place.find({
      source: 'community', status: 'approved', ...(category ? { category } : {}),
      location: { $near: { $geometry: { type: 'Point', coordinates: [Number(lng), Number(lat)] }, $maxDistance: 5000 } },
    }).select('name category address hours location').limit(50).lean();
    return res.json({ places });
  } catch (error) { next(error); }
});
router.get('/:placeId', details);

module.exports = router;
