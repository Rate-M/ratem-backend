const { createHash, randomBytes } = require('node:crypto');
const bcrypt = require('bcrypt');
const User = require('../users/user.model');
const { availableAccount, isSuspended, suspensionDetails } = require('../users/account-status');
const { generateSecret, encryptSecret, decryptSecret, verifyCode } = require('./totp');

const hash = (value) => createHash('sha256').update(value).digest('hex');
const randomToken = () => randomBytes(32).toString('hex');
const activeAccount = () => ({ deletionRequestedAt: null, ...availableAccount() });
const challengeFields = { mfaChallenge: '', mfaChallengeExpires: '', mfaAttempts: '' };

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

async function startLoginChallenge(user) {
  const challenge = randomToken();
  const result = await User.updateOne(
    { _id: user._id, passwordHash: user.passwordHash, mfaVersion: user.mfaVersion, mfaEnabled: true, ...activeAccount() },
    { $set: { mfaChallenge: hash(challenge), mfaChallengeExpires: new Date(Date.now() + 5 * 60_000), mfaAttempts: 5 } },
  );
  if (!result.matchedCount) fail('Vuelve a iniciar sesión.', 409);
  return { mfaRequired: true, challenge };
}

async function verifyLoginChallenge(challenge, code) {
  if (typeof challenge !== 'string' || !/^[a-f0-9]{64}$/.test(challenge) ||
      typeof code !== 'string' || !/^(?:\d{6}|[a-f0-9]{20})$/i.test(code)) fail('Ingresa un código válido.');
  const filter = { mfaChallenge: hash(challenge), mfaChallengeExpires: { $gt: new Date() }, mfaEnabled: true };
  const account = await User.findOneAndUpdate(
    { ...filter, mfaAttempts: { $gt: 0 }, deletionRequestedAt: null },
    { $inc: { mfaAttempts: -1 } },
    { returnDocument: 'after' },
  ).select('+totpSecret');
  if (!account) fail('El intento venció o se agotaron los intentos. Vuelve a iniciar sesión.', 401);
  if (isSuspended(account)) {
    const suspension = suspensionDetails(account);
    throw Object.assign(new Error(suspension.message), { status: 403, suspension });
  }
  const step = verifyCode(decryptSecret(account.totpSecret), code);
  const recoveryHash = code.length === 20 ? hash(code.toLowerCase()) : null;
  if (step === null && !recoveryHash) fail('Código incorrecto.', 401);
  const guard = step === null ? { mfaRecovery: recoveryHash } : { mfaLastStep: { $lt: step } };
  const update = step === null ? { $pull: { mfaRecovery: recoveryHash } } : { $set: { mfaLastStep: step } };
  const user = await User.findOneAndUpdate(
    { ...filter, ...guard, ...activeAccount(), _id: account._id, mfaVersion: account.mfaVersion },
    { ...update, $unset: challengeFields },
    { returnDocument: 'after' },
  );
  if (!user) fail('Código incorrecto o ya utilizado.', 401);
  return user;
}

async function setupAuthenticator(account, password) {
  if (typeof password !== 'string' || !await bcrypt.compare(password, account.passwordHash)) fail('Contraseña incorrecta.', 401);
  const secret = generateSecret();
  const result = await User.updateOne(
    { _id: account._id, passwordHash: account.passwordHash, mfaEnabled: { $ne: true }, ...activeAccount() },
    { $set: { mfaSetupSecret: encryptSecret(secret), mfaSetupExpires: new Date(Date.now() + 10 * 60_000) } },
  );
  if (!result.matchedCount) fail('Google Authenticator ya está activo o la cuenta cambió.', 409);
  const uri = new URL('otpauth://totp/' + 'Rate%26Rated:' + encodeURIComponent(account.email));
  uri.search = new URLSearchParams({ secret, issuer: 'Rate&Rated', algorithm: 'SHA1', digits: '6', period: '30' }).toString();
  return { secret, uri: uri.href };
}

async function enableAuthenticator(id, code) {
  const filter = { _id: id, mfaEnabled: { $ne: true }, mfaSetupExpires: { $gt: new Date() }, ...activeAccount() };
  const user = await User.findOne(filter).select('+mfaSetupSecret');
  if (!user?.mfaSetupSecret) fail('La configuración venció. Genera otro QR.', 409);
  const step = verifyCode(decryptSecret(user.mfaSetupSecret), code);
  if (step === null) fail('Código incorrecto.', 401);
  const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(10).toString('hex'));
  const enabled = await User.findOneAndUpdate(
    { ...filter, mfaSetupSecret: user.mfaSetupSecret },
    { $set: { mfaEnabled: true, totpSecret: user.mfaSetupSecret, mfaLastStep: step,
      mfaVersion: randomToken(), mfaRecovery: recoveryCodes.map(hash) },
      $unset: { mfaSetupSecret: '', mfaSetupExpires: '' } },
    { returnDocument: 'after' },
  );
  if (!enabled) fail('La configuración cambió. Genera otro QR.', 409);
  return { user: enabled, recoveryCodes };
}

async function disableAuthenticator(account, password, code) {
  if (typeof password !== 'string' || !await bcrypt.compare(password, account.passwordHash)) fail('Contraseña incorrecta.', 401);
  const filter = { _id: account._id, passwordHash: account.passwordHash, mfaEnabled: true, mfaVersion: account.mfaVersion, ...activeAccount() };
  const current = await User.findOne(filter).select('+totpSecret');
  if (!current) fail('La configuración cambió.', 409);
  const step = verifyCode(decryptSecret(current.totpSecret), code);
  const recoveryHash = typeof code === 'string' && /^[a-f0-9]{20}$/i.test(code) ? hash(code.toLowerCase()) : null;
  if (step === null && !recoveryHash) fail('Código incorrecto.', 401);
  const guard = step === null ? { mfaRecovery: recoveryHash } : { mfaLastStep: { $lt: step } };
  const user = await User.findOneAndUpdate(
    { ...filter, ...guard },
    { $set: { mfaEnabled: false, mfaVersion: randomToken() },
      $unset: { ...challengeFields, totpSecret: '', mfaLastStep: '', mfaRecovery: '' } },
    { returnDocument: 'after' },
  );
  if (!user) fail('Código incorrecto o ya utilizado.', 401);
  return user;
}

module.exports = { startLoginChallenge, verifyLoginChallenge, setupAuthenticator, enableAuthenticator, disableAuthenticator };
