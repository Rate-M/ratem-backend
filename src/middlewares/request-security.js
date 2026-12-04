const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function trustedOrigin(req, res, next) {
  const origin = req.get('Origin');
  const allowed = [process.env.CLIENT_URL, process.env.FRONTEND_HTTPS_ORIGIN].filter(Boolean);
  if (!safeMethods.has(req.method) && origin && !allowed.includes(origin)) {
    return res.status(403).json({ message: 'Origen de la solicitud no autorizado' });
  }
  return next();
}

function unsafeKey(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) =>
    key.startsWith('$') || key.includes('.') || key === '__proto__' || unsafeKey(item)
  );
}

function rejectOperators(req, res, next) {
  if (unsafeKey(req.body) || unsafeKey(req.query)) {
    return res.status(400).json({ message: 'La solicitud contiene campos inválidos' });
  }
  return next();
}

module.exports = { trustedOrigin, rejectOperators };
