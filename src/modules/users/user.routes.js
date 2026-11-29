const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const authenticate = require('../../middlewares/auth');
const { Block, blockUser } = require('./block.model');
const User = require('./user.model');
const Profile = require('../profiles/profile.model');
const { requestDeletion } = require('./user-deletion.service');

const router = Router();
const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Demasiados intentos, intenta de nuevo en un minuto' },
});

router.post('/me/deletion-requests', authenticate, limiter, async (req, res, next) => {
  if (
    !req.body || typeof req.body.password !== 'string' || !req.body.password ||
    req.body.confirmDeletion !== true ||
    Object.keys(req.body).some((key) => !['password', 'confirmDeletion'].includes(key))
  ) {
    return res.status(400).json({ message: 'Confirma la eliminación y proporciona tu contraseña' });
  }
  try {
    await requestDeletion(req.user.id, req.body.password);
    res.status(202).json({
      message: 'Solicitud de eliminación recibida. Tu cuenta ha sido deshabilitada',
      status: 'pending',
    });
  } catch (error) {
    next(error);
  }
});

router.get('/me/blocks', authenticate, async (req, res, next) => {
  try {
    const rows = await Block.find({ from: req.user.id }).sort({ createdAt: -1 }).select('to').lean();
    const profiles = await Profile.find({ user: { $in: rows.map(row => row.to) } }).select('user name').lean();
    const names = new Map(profiles.map(profile => [String(profile.user), profile.name]));
    return res.json(rows.map(row => ({ id: row.to, name: names.get(String(row.to)) || 'Perfil bloqueado' })));
  } catch (error) { next(error); }
});

router.put('/me/blocks/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!/^[a-f0-9]{24}$/i.test(id) || id.toLowerCase() === String(req.user.id)) {
      return res.status(400).json({ message: 'Perfil inválido' });
    }
    if (!await User.exists({ _id: id, deletionRequestedAt: null })) {
      return res.status(404).json({ message: 'Perfil no disponible' });
    }
    await blockUser(req.user.id, id);
    return res.sendStatus(204);
  } catch (error) { next(error); }
});

router.delete('/me/blocks/:id', authenticate, async (req, res, next) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(400).json({ message: 'Perfil inválido' });
    await Block.deleteOne({ from: req.user.id, to: req.params.id });
    return res.sendStatus(204);
  } catch (error) { next(error); }
});

module.exports = router;
