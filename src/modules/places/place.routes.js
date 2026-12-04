const { Router } = require('express');
const { Types } = require('mongoose');
const { placePhotoDirectory } = require('./place-photos');
const { addressLookup, parseCommunityPlace } = require('./community-place');
const authenticate = require('../../middlewares/auth');
const requireVerification = require('../../middlewares/require-verification');
const Place = require('./place.model');
const { search, details } = require('./place.controller');

const router = Router();
const categories = ['cafe', 'parque', 'restaurante'];
const approvedCommunity = { source: 'community', status: 'approved' };
const communityFields = 'name category address hours location photos';
const isObjectId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
const accentGroups = { a: '[aáä]', e: '[eéë]', i: '[iíï]', o: '[oóö]', u: '[uúü]', n: '[nñ]' };

function catalogSearch(query) {
  const normalized = query.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const pattern = [...normalized].map((char) =>
    accentGroups[char] || char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  ).join('');
  return new RegExp(pattern, 'i');
}

router.get('/community/:id/photos/:filename', async (req, res, next) => {
  try {
    const { id, filename } = req.params;
    if (!isObjectId(id) || !/^[a-f0-9-]{36}\.(?:jpg|png)$/.test(filename) ||
      !await Place.exists({ ...approvedCommunity, _id: id, photos: filename })) {
      return res.sendStatus(404);
    }
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(filename, { root: placePhotoDirectory, cacheControl: false }, (error) => {
      if (!error || res.headersSent) return;
      if (error.status === 404) return res.sendStatus(404);
      return next(error);
    });
  } catch (error) { next(error); }
});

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
      (category !== undefined && !categories.includes(category))) {
      return res.status(400).json({ message: 'Coordenadas o categoría inválidas' });
    }
    const places = await Place.find({
      ...approvedCommunity, ...(category ? { category } : {}),
      location: { $near: { $geometry: { type: 'Point', coordinates: [Number(lng), Number(lat)] }, $maxDistance: 5000 } },
    }).select(communityFields).limit(50).lean();
    return res.json({ places });
  } catch (error) { next(error); }
});
router.get('/community/catalog', async (req, res, next) => {
  try {
    const { q = '', category, before } = req.query;
    if (typeof q !== 'string' || q.length > 100 ||
      (category !== undefined && !categories.includes(category)) ||
      (before !== undefined && !isObjectId(before))) {
      return res.status(400).json({ message: 'Filtros del catálogo inválidos' });
    }
    const filter = { ...approvedCommunity };
    if (category) filter.category = category;
    if (before) filter._id = { $lt: new Types.ObjectId(before) };
    if (q.trim()) {
      const pattern = catalogSearch(q.trim());
      filter.$or = [{ name: pattern }, { address: pattern }];
    }
    const pageSize = 30;
    const rows = await Place.find(filter).select(communityFields).sort({ _id: -1 })
      .limit(pageSize + 1).lean();
    const places = rows.slice(0, pageSize);
    return res.json({ places, nextCursor: rows.length > pageSize ? String(places.at(-1)._id) : null });
  } catch (error) { next(error); }
});

router.get('/community/:id', async (req, res, next) => {
  try {
    if (!isObjectId(req.params.id)) return res.sendStatus(404);
    const place = await Place.findOne({ ...approvedCommunity, _id: req.params.id }).select(communityFields).lean();
    if (!place) return res.status(404).json({ message: 'El lugar ya no está disponible.' });
    return res.json({ place });
  } catch (error) { next(error); }
});
router.get('/:placeId', details);

module.exports = router;
