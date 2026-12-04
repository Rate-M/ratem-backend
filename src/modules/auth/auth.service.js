const { startLoginChallenge } = require('./mfa.service');
const { isSuspended, suspensionDetails } = require('../users/account-status');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../users/user.model');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../../config/mail');
const { recordConsents } = require('../consents/consent.service');



async function registerUser({
  email,
  password,
  acceptPrivacy,
  acceptTerms,
}) {
  if (acceptPrivacy !== true || acceptTerms !== true) {
    const error = new Error(
      'Debes aceptar el aviso de privacidad y los términos de servicio'
    );
    error.status = 400;
    throw error;
  }
  const existing = await User.findOne({ email });
  if (existing) {
    const error = new Error('El correo ya está registrado');
    error.status = 409;
    throw error;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({ email, passwordHash });

  await recordConsents(user._id, ['privacy', 'terms']);
  const token = crypto.randomBytes(32).toString('hex');

  user.emailVerificationTokenHash = crypto
    .createHash('sha256')
    .update(token)
    .digest('hex');
  
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await user.save();
    await sendVerificationEmail(user.email, token);

  return user;
}

async function loginUser({ email, password }) {
  const user = await User.findOne({ email });

  const genericError = new Error('Credenciales inválidas');
  genericError.status = 401;

  if (!user || user.deletionRequestedAt) throw genericError;

  const match = await bcrypt.compare(password, user.passwordHash);
  if (!match) throw genericError;

  if (isSuspended(user)) {
    const suspension = suspensionDetails(user);
    throw Object.assign(new Error(suspension.message), { status: 403, suspension });
  }

  if (user.mfaEnabled) return startLoginChallenge(user);
  return { token: issueSession(user), user };
}

function issueSession(user) {
  return jwt.sign(
    { sub: user._id.toString(), role: user.role, ...(user.mfaVersion ? { mfaVersion: user.mfaVersion } : {}) },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN }
  );
}

async function forgotPassword({ email }) {
  const user = await User.findOne({ email });

  if (!user || user.deletionRequestedAt) return;

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

  user.passwordResetTokenHash = tokenHash;
  user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hora
  await user.save();

  try {
    await sendPasswordResetEmail(user.email, rawToken);
  } catch {
    // La respuesta HTTP sigue siendo la misma para correos registrados y desconocidos.
    console.error('No se pudo enviar el correo de recuperación.');
  }
}

async function resetPassword({ token, password }) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetExpires: { $gt: new Date() },
  });

  if (!user || user.deletionRequestedAt) {
    const error = new Error('El enlace es inválido o ya expiró');
    error.status = 400;
    throw error;
  }

  user.passwordHash = await bcrypt.hash(password, 10);
  user.passwordResetTokenHash = null;
  user.passwordResetExpires = null;
  user.mfaChallenge = null;
  user.mfaChallengeExpires = null;
  user.mfaAttempts = null;
  user.mfaSetupSecret = null;
  user.mfaSetupExpires = null;
  await user.save();
}
async function verifyEmail(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    const error = new Error('Enlace de confirmación inválido');
    error.status = 400;
    throw error;
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  
  const user = await User.findOneAndUpdate(
    {
      emailVerificationTokenHash: tokenHash,
      deletionRequestedAt: null,
      emailVerificationExpires: { $gt: new Date() },
    },
    {
      $set: {
        emailVerified: true,
        emailVerificationTokenHash: null,
        emailVerificationExpires: null,
      },
    },
    { returnDocument: 'after' }
  );
  if (!user) {
    const error = new Error('Enlace de confirmación inválido o expirado');
    error.status = 400;
    throw error;
  }
  return user;
}

module.exports = { registerUser, loginUser, issueSession, forgotPassword, resetPassword, verifyEmail };
