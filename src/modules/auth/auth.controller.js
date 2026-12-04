const { canInviteSupport } = require('../moderation/support-invitation.service');
const { validationResult } = require('express-validator');
const { registerUser, loginUser, issueSession, forgotPassword, resetPassword, verifyEmail} = require('./auth.service');

async function register(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const user = await registerUser(req.body);
    res.status(201).json({
      id: user._id,
      email: user.email,
      verificationStatus: user.verificationStatus,
    });
  } catch (err) {
    next(err);
  }
}

function loginPayload(user, token = issueSession(user)) {
  return { token, user: {
    id: user._id, email: user.email, role: user.role,
    canInviteSupport: canInviteSupport(user), verificationStatus: user.verificationStatus,
  } };
}

async function login(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const result = await loginUser(req.body);
    if (result.mfaRequired) return res.status(202).json(result);
    res.status(200).json(loginPayload(result.user, result.token));
  } catch (err) {
    if (err.suspension) return res.status(403).json(err.suspension);
    next(err);
  }
}

async function forgotPasswordHandler(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    await forgotPassword(req.body);
    res.status(200).json({
      message: 'Si el correo existe, se envió un enlace de recuperación',
    });
  } catch (err) {
    next(err);
  }
}

async function resetPasswordHandler(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    await resetPassword(req.body);
    res.status(200).json({ message: 'Contraseña actualizada correctamente' });
  } catch (err) {
    next(err);
  }
}
async function verifyEmailHandler(req, res, next) {
  try {
    await verifyEmail(req.query.token);

    res.status(200).json({
      message: 'Correo confirmado correctamente',
    });
  } catch (err) {
    next(err);
  }
}

async function getVerificationStatus(req, res, next) {
  try {
    const user = req.account;
    if (!user) {
      return res.status(401).json({ message: 'Usuario no encontrado' });
    }

    res.set('Cache-Control', 'no-store');
    res.status(200).json({ verificationStatus: user.verificationStatus || 'pending' });
  } catch (error) {
    next(error);
  }
}

module.exports = { loginPayload, register, login, forgotPasswordHandler, resetPasswordHandler, verifyEmailHandler, getVerificationStatus };
