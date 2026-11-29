const User = require('../users/user.model');

const actions = ['warn', 'watch', 'suspend', 'ban', 'restore'];

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function parseAccountAction(body, role) {
  const { action, days, reason } = body ?? {};
  if (!actions.includes(action) ||
    typeof reason !== 'string' || !reason.trim() || reason.trim().length > 300 ||
    (action === 'suspend' ? !Number.isInteger(days) || days < 1 || days > 30 : days !== undefined)) {
    fail(400, 'Acción o motivo inválido');
  }
  const admin = role === 'admin';
  if (action === 'ban' && !admin) fail(403, 'Acceso restringido');
  return { action, days, note: reason.trim(), at: new Date(), admin };
}

async function applyAccountAction(target, actor, { action, days, note, at, admin }, session) {
  const updates = {
    warn: {},
    watch: { underWatch: true },
    suspend: { suspendedUntil: new Date(at.getTime() + days * 86400000) },
    ban: { suspendedPermanently: true },
    restore: { underWatch: false, suspendedUntil: null, suspendedPermanently: false },
  };
  const account = await User.findOneAndUpdate(
    { _id: target, role: 'user', deletionRequestedAt: null, ...(!admin ? { suspendedPermanently: { $ne: true } } : {}) },
    { $set: updates[action], $push: { moderationHistory: { actor, state: action, note, at } } },
    { returnDocument: 'after', projection: { underWatch: 1, suspendedUntil: 1, suspendedPermanently: 1 }, runValidators: true, session }
  ).lean();
  if (!account) fail(404, 'Cuenta no disponible para esta acción');
  return account;
}

module.exports = { actions, parseAccountAction, applyAccountAction };
