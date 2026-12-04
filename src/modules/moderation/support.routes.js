const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const { inviteSupport } = require('./support-invitation.service');
const { Types } = require('mongoose');
const Place = require('../places/place.model');
const { uploadPlacePhotos, withPlacePhotos, roomForPhotos } = require('../places/place-photos');
const { addressLookup, parseCommunityPlace } = require('../places/community-place');
const Profile = require('../profiles/profile.model');
const User = require('../users/user.model');
const Verification = require('../verification/verification.model');
const VerificationArchive = require('../verification/verification-archive.model');
const { decideSupportVerification } = require('../verification/verification.service');
const { slots } = require('../verification/evidence');
const Consent = require('../consents/consent.model');
const { CURRENT_VERSIONS } = require('../../config/legal');
const Report = require('./report.model');

const { parseAccountAction, applyAccountAction } = require('./account-action');

const router = Router();
const idPattern = /^[a-f0-9]{24}$/i;
const placeTransitions = { approved: ['pending', 'removed'], rejected: ['pending'], removed: ['approved'] };
const placeStatuses = ['pending', ...Object.keys(placeTransitions)];
const accountStatuses = ['active', 'watch', 'suspended'];
const verificationStatuses = ['pending', 'approved', 'rejected', 'expired'];
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function textFilter(value) {
  return typeof value === 'string' && value.length <= 100;
}

function pageNumber(value = '1') {
  return typeof value === 'string' && /^[1-9]\d{0,3}$/.test(value) ? Number(value) : null;
}

async function page(model, filter, projection, number, order = -1) {
  const rows = await model.find(filter).select(projection).sort({ _id: order })
    .skip((number - 1) * 50).limit(51).lean();
  return { items: rows.slice(0, 50), nextPage: rows.length > 50 ? number + 1 : null };
}

router.get('/places', async (req, res, next) => {
  try {
    const { status, q = '' } = req.query;
    const number = pageNumber(req.query.page);
    if (!number || !textFilter(q) || (status !== undefined && !placeStatuses.includes(status))) {
      return res.status(400).json({ message: 'Filtros inválidos' });
    }
    const filter = { source: 'community' };
    if (status) filter.status = status;
    if (q.trim()) {
      const regex = new RegExp(escapeRegex(q.trim()), 'i');
      filter.$or = [{ name: regex }, { address: regex }];
    }
    return res.json(await page(Place, filter,
      'name category address hours location photos createdBy status createdAt moderation', number, 1));
  } catch (error) { next(error); }
});

router.post('/places/address-search', addressLookup);

router.post('/places', uploadPlacePhotos, async (req, res, next) => {
  try {
    const body = req.body ?? {};
    if (req.is('multipart/form-data')) {
      for (const axis of ['latitude', 'longitude']) {
        body[axis] = typeof body[axis] === 'string' && body[axis].trim() ? Number(body[axis]) : NaN;
      }
    }
    const data = parseCommunityPlace(body);
    if (!data) return res.status(400).json({ message: 'Revisa los datos del lugar' });
    const at = new Date();
    const place = await withPlacePhotos(req.files, (photos) => Place.create({
      ...data, photos, createdBy: req.user.id, status: 'approved',
      moderation: { actor: req.user.id, state: 'approved', note: 'Publicado por Soporte', at },
    }));
    return res.status(201).json({ id: place._id, status: place.status });
  } catch (error) { next(error); }
});

router.patch('/places/:id', uploadPlacePhotos, async (req, res, next) => {
  try {
    const { status, reason = '' } = req.body ?? {};
    const count = req.files?.length ?? 0;
    if (!idPattern.test(req.params.id) || (typeof status !== 'string' || !Object.hasOwn(placeTransitions, status)) ||
      (count && status !== 'approved') || typeof reason !== 'string' ||
      reason.trim().length > 300 || (status !== 'approved' && !reason.trim())) {
      return res.status(400).json({ message: 'Decisión inválida' });
    }
    const decision = { actor: req.user.id, state: status, note: reason.trim(), at: new Date() };
    const place = await withPlacePhotos(req.files, (photos) => Place.findOneAndUpdate(
      { _id: req.params.id, source: 'community', status: { $in: placeTransitions[status] }, ...roomForPhotos(count) },
      { $set: { status, moderation: decision }, ...(count ? { $push: { photos: { $each: photos } } } : {}) },
      { returnDocument: 'after', runValidators: true, projection: { status: 1, moderation: 1, photos: 1 } }
    ).lean());
    if (!place) return res.status(409).json({ message: 'El lugar cambió de estado o no existe' });
    return res.json(place);
  } catch (error) { next(error); }
});

router.post('/places/:id/photos', uploadPlacePhotos, async (req, res, next) => {
  try {
    const count = req.files?.length ?? 0;
    if (!idPattern.test(req.params.id) || !count) {
      return res.status(400).json({ message: 'Selecciona las fotos del lugar.' });
    }
    const place = await withPlacePhotos(req.files, (photos) => Place.findOneAndUpdate(
      { _id: req.params.id, source: 'community', status: 'approved', ...roomForPhotos(count) },
      { $push: { photos: { $each: photos } } },
      { returnDocument: 'after', projection: { photos: 1 } }
    ).lean());
    if (!place) return res.status(409).json({ message: 'El lugar no está publicado o ya alcanzó el límite de tres fotos.' });
    return res.json(place);
  } catch (error) { next(error); }
});

router.get('/users', async (req, res, next) => {
  try {
    const { status, verification, q = '' } = req.query;
    const number = pageNumber(req.query.page);
    if (!number || !textFilter(q) || (status !== undefined && !accountStatuses.includes(status)) ||
      (verification !== undefined && !['pending', 'approved', 'rejected'].includes(verification))) {
      return res.status(400).json({ message: 'Filtros inválidos' });
    }
    const filter = { deletionRequestedAt: null };
    const now = new Date();
    if (status === 'suspended') filter.$or = [{ suspendedUntil: { $gt: now } }, { suspendedPermanently: true }];
    if (status === 'active' || status === 'watch') {
      filter.suspendedPermanently = { $ne: true };
      filter.$or = [{ suspendedUntil: null }, { suspendedUntil: { $lte: now } }];
      filter.underWatch = status === 'watch' ? true : { $ne: true };
    }
    if (verification) filter.verificationStatus = verification;
    if (q.trim()) {
      const term = q.trim();
      const regex = new RegExp(escapeRegex(term), 'i');
      const names = await Profile.find({ name: regex }).distinct('user');
      const matches = [{ email: regex }, { _id: { $in: names } }];
      if (idPattern.test(term)) matches.push({ _id: term });
      filter.$and = [{ $or: matches }];
    }
    const result = await page(User, filter,
      'email role verificationStatus emailVerified underWatch suspendedUntil suspendedPermanently createdAt', number);
    const ids = result.items.map((user) => user._id);
    const [profiles, counts] = await Promise.all([
      Profile.find({ user: { $in: ids } }).select('user name').lean(),
      Report.aggregate([{ $match: { reportedUser: { $in: ids } } }, { $group: { _id: '$reportedUser', count: { $sum: 1 } } }]),
    ]);
    const names = new Map(profiles.map((profile) => [String(profile.user), profile.name]));
    const reports = new Map(counts.map((row) => [String(row._id), row.count]));
    result.items = result.items.map((user) => ({
      ...user,
      name: names.get(String(user._id)) ?? null,
      reportCount: reports.get(String(user._id)) ?? 0,
      status: user.suspendedPermanently || user.suspendedUntil > now ? 'suspended' : user.underWatch ? 'watch' : 'active',
    }));
    return res.json(result);
  } catch (error) { next(error); }
});

router.patch('/users/:id/status', async (req, res, next) => {
  try {
    if (!idPattern.test(req.params.id)) return res.status(400).json({ message: 'Cuenta inválida' });
    const decision = parseAccountAction(req.body, req.account.role);
    const account = await applyAccountAction(req.params.id, req.user.id, decision);
    return res.json(account);
  } catch (error) { next(error); }
});

router.post('/support-invitations', rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Espera un minuto antes de enviar más invitaciones.' },
}), body('email').isString().trim().isLength({ max: 254 }).isEmail().normalizeEmail(), async (req, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ message: 'Escribe un correo válido.' });
  try {
    await inviteSupport(req.account, req.body.email);
    res.status(201).json({ message: 'Invitación enviada. El enlace vence en 24 horas.' });
  } catch (error) { next(error); }
});

router.get('/verifications', async (req, res, next) => {
  try {
    const { status, user, q = '' } = req.query;
    const number = pageNumber(req.query.page);
    if (!number || !textFilter(q) || (user !== undefined && (typeof user !== 'string' || !idPattern.test(user))) ||
      (status !== undefined && !verificationStatuses.includes(status))) {
      return res.status(400).json({ message: 'Filtros inválidos' });
    }
    const filter = {};
    if (status) filter.status = status;
    if (user) filter.user = user;
    if (q.trim()) {
      const term = q.trim();
      const ids = await Profile.find({ name: new RegExp(escapeRegex(term), 'i') }).distinct('user');
      filter.$or = [{ user: { $in: ids } }];
      if (idPattern.test(term)) filter.$or.push({ _id: term }, { user: term });
    }
    const result = await page(Verification, filter,
      'user provider status providerStatus decidedAt createdAt supportReview documentType evidenceExpiresAt', number, 1);
    const pending = result.items.filter((item) => item.provider === 'support' && item.status === 'pending');
    const accounts = await User.find({
      _id: { $in: pending.map((item) => item.user) }, deletionRequestedAt: null,
    }).select('email').lean();
    const emails = new Map(accounts.map((account) => [String(account._id), account.email]));
    for (const item of pending) item.email = emails.get(String(item.user));
    const reviewed = result.items.filter((item) => item.provider === 'support' && item.supportReview);
    if (reviewed.length) {
      const archives = await VerificationArchive.find({
        _id: { $in: reviewed.map((item) => item._id) }, expiresAt: { $gt: new Date() },
      }).select('expiresAt').lean();
      const expirations = new Map(archives.map((item) => [String(item._id), item.expiresAt]));
      for (const item of reviewed) item.evidenceExpiresAt = expirations.get(String(item._id));
    }
    res.set('Cache-Control', 'no-store');
    return res.json(result);
  } catch (error) { next(error); }
});

router.get('/verifications/:id/evidence/:slot', async (req, res, next) => {
  try {
    const { id, slot } = req.params;
    if (!idPattern.test(id) || !slots.includes(slot)) return res.sendStatus(404);
    const session = await Verification.findOne({ _id: id, provider: 'support' }).select('user status').lean();
    if (!session || String(session.user) === req.user.id || !await User.exists({ _id: session.user, deletionRequestedAt: null }) ||
      !await Consent.exists({ user: session.user, type: 'biometric', version: CURRENT_VERSIONS.biometric, revokedAt: null })) {
      return res.sendStatus(404);
    }
    const photoSource = session.status === 'pending'
      ? await Verification.findOne({ _id: id, status: 'pending', evidenceExpiresAt: { $gt: new Date() } }).select('+evidence')
      : await VerificationArchive.findOne({ _id: id, user: session.user, expiresAt: { $gt: new Date() } }).select('+evidence');
    const photo = photoSource?.evidence?.[slot];
    if (!photo) return res.sendStatus(404);
    return res.set('Cache-Control', 'private, no-store').type('jpeg').send(photo);
  } catch (error) { next(error); }
});

router.patch('/verifications/:id/review', async (req, res, next) => {
  try {
    const { note, status } = req.body ?? {};
    if (!idPattern.test(req.params.id) || typeof note !== 'string' || !note.trim() || note.trim().length > 300) {
      return res.status(400).json({ message: 'Nota de revisión inválida' });
    }
    if (status !== undefined) {
      if (!['approved', 'rejected'].includes(status)) {
        return res.status(400).json({ message: 'Selecciona aprobar o rechazar la verificación' });
      }
      return res.json(await decideSupportVerification(req.params.id, req.user.id, status, note.trim()));
    }
    const review = { actor: req.user.id, state: 'reviewed', note: note.trim(), at: new Date() };
    const session = await Verification.findOneAndUpdate(
      { _id: req.params.id, supportReview: null, provider: { $ne: 'support' } }, { $set: { supportReview: review } },
      { returnDocument: 'after', runValidators: true, projection: { status: 1, supportReview: 1 } }
    ).lean();
    if (!session) return res.status(409).json({ message: 'La sesión ya fue revisada o no existe' });
    return res.json(session);
  } catch (error) { next(error); }
});

function activitySource(model, path, category, { many = true, state = 'state' } = {}) {
  const activity = '$' + path;
  return {
    coll: model.collection.name,
    pipeline: [
      { $match: { [path + '.at']: { $exists: true } } },
      ...(many ? [{ $unwind: activity }] : []),
      { $project: {
        category: { $literal: category }, actor: activity + '.actor', at: activity + '.at',
        action: activity + '.' + state, note: { $ifNull: [activity + '.note', ''] },
      } },
    ],
  };
}

function csvCell(value) {
  const text = String(value ?? '');
  return '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
}

router.get('/activity', async (req, res, next) => {
  try {
    const { category, actor, format = 'json' } = req.query;
    const number = pageNumber(req.query.page);
    const sources = [
      activitySource(Report, 'audit', 'reports', { state: 'status' }),
      activitySource(Place, 'moderation', 'places', { many: false }),
      activitySource(User, 'moderationHistory', 'users'),
      activitySource(User, 'roleHistory', 'users', { state: 'role' }),
      activitySource(Verification, 'supportReview', 'verifications', { many: false }),
    ];
    if (!number || !['json', 'csv'].includes(format) ||
      (category !== undefined && !['reports', 'places', 'users', 'verifications'].includes(category)) ||
      (actor !== undefined && (typeof actor !== 'string' || !idPattern.test(actor)))) {
      return res.status(400).json({ message: 'Filtros inválidos' });
    }
    const [first, ...rest] = sources;
    const filters = { ...(category ? { category } : {}), ...(actor ? { actor: new Types.ObjectId(actor) } : {}) };
    const limit = format === 'csv' ? 500 : 50;
    const rows = await Report.aggregate([
      ...first.pipeline, ...rest.map((source) => ({ $unionWith: source })), { $match: filters },
      { $sort: { at: -1, _id: -1, category: 1, action: 1 } },
      { $skip: (number - 1) * limit }, { $limit: limit + 1 },
    ]);
    const items = rows.slice(0, limit);
    const nextPage = rows.length > limit ? number + 1 : null;
    if (format === 'json') return res.json({ items, nextPage });
    res.append('Access-Control-Expose-Headers', 'X-Next-Page');
    if (nextPage) res.set('X-Next-Page', String(nextPage));
    const csv = ['fecha,categoria,referencia,actor,accion,nota', ...items.map((row) =>
      [row.at.toISOString(), row.category, row._id, row.actor, row.action, row.note].map(csvCell).join(','))];
    return res.attachment('actividad-soporte.csv').type('text/csv').send(csv.join('\r\n') + '\r\n');
  } catch (error) { next(error); }
});

module.exports = router;
