const { randomUUID } = require('node:crypto');
const User = require('../users/user.model');
const Consent = require('../consents/consent.model');
const { CURRENT_VERSIONS } = require('../../config/legal');
const VerificationSession = require('./verification.model');
const VerificationArchive = require('./verification-archive.model');
const { getProvider } = require('./providers');
const { applyVerificationRules } = require('./verification.rules');

const USER_STATUS = {
  approved: 'approved',
  rejected: 'rejected',
  expired: 'pending',
};

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function serializeSession(session) {
  return {
    id: session._id,
    provider: session.provider,
    status: session.status,
    verificationUrl: session.verificationUrl,
    createdAt: session.createdAt,
  };
}

async function startVerification(userId, documentType, evidence, retainAfterReview = false) {
  return VerificationSession.db.transaction(async (transaction) => {
    // The account write serializes requests and decisions for the same user.
    const account = await User.findOneAndUpdate(
      { _id: userId, deletionRequestedAt: null, verificationStatus: { $ne: 'approved' } },
      { $set: { verificationStatus: 'pending' } },
      { session: transaction }
    );
    if (!account) fail('La cuenta no admite otra verificación', 409);

    if (!await Consent.exists({
      user: userId, type: 'biometric', version: CURRENT_VERSIONS.biometric, revokedAt: null,
    }).session(transaction)) fail('Autoriza primero la revisión de tus fotos.', 403);

    const pending = await VerificationSession.findOne({
      user: userId, provider: 'support', status: 'pending',
    }).session(transaction);
    if (pending?.evidenceExpiresAt > new Date()) return { session: pending, created: false };
    if (pending) {
      pending.documentType = documentType;
      pending.evidence = evidence;
      pending.retainAfterReview = retainAfterReview;
      pending.evidenceExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await pending.save({ session: transaction });
      return { session: pending, created: false };
    }

    const [session] = await VerificationSession.create([{
      user: userId, provider: 'support', providerSessionId: randomUUID(), documentType, evidence, retainAfterReview,
      evidenceExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }], { session: transaction });
    return { session, created: true };
  });
}

async function handleWebhook({ rawBody, headers, body }) {
  const provider = getProvider();

  if (!provider.verifyWebhook({ rawBody, headers })) {
    fail('Firma del webhook inválida', 401);
  }

  const parsed = provider.parseWebhook(body);

  if (!parsed) {
    return;
  }

  const result = applyVerificationRules(parsed);

  const session = await VerificationSession.findOne({
    provider: provider.name,
    providerSessionId: result.providerSessionId,
  });

  if (!session) {
    fail('Sesión de verificación no encontrada', 404);
  }

  if (session.status !== 'pending') {
    return;
  }

  const updates = { providerStatus: result.providerStatus };

  if (result.status) {
    updates.status = result.status;
    updates.decidedAt = new Date();
  }

  const updated = await VerificationSession.findOneAndUpdate(
    { _id: session._id, status: 'pending' },
    { $set: updates },
    { returnDocument: 'after' }
  );

  if (updated && result.status) {
    await User.updateOne(
      { _id: session.user },
      { $set: { verificationStatus: USER_STATUS[result.status] } }
    );
  }
}

async function decideSupportVerification(id, actor, status, note) {
  await VerificationArchive.init();
  return VerificationSession.db.transaction(async (transaction) => {
    const session = await VerificationSession.findOne({
      _id: id, provider: 'support', status: 'pending', evidenceExpiresAt: { $gt: new Date() },
    }).select('+evidence').session(transaction);
    if (!session) fail('La solicitud ya fue resuelta o no existe', 409);
    if (String(session.user) === actor) fail('No puedes verificar tu propia cuenta', 403);

    if (!await Consent.exists({
      user: session.user, type: 'biometric', version: CURRENT_VERSIONS.biometric, revokedAt: null,
    }).session(transaction)) fail('La autorización ya no está vigente.', 409);

    const account = await User.updateOne(
      { _id: session.user, deletionRequestedAt: null, verificationStatus: 'pending' },
      { $set: { verificationStatus: status } },
      { session: transaction }
    );
    if (!account.matchedCount) fail('La cuenta no tiene una verificación pendiente', 409);

    session.status = status;
    session.decidedAt = new Date();
    session.supportReview = { actor, state: status, note, at: session.decidedAt };
    if (session.retainAfterReview && session.evidence) {
      const { front, back, selfie } = session.evidence;
      await VerificationArchive.create([{
        _id: session._id, user: session.user, expiresAt: session.evidenceExpiresAt,
        evidence: { front, back, selfie },
      }], { session: transaction });
    }
    session.evidence = undefined;
    session.evidenceExpiresAt = undefined;
    session.markModified('evidence');
    await session.save({ session: transaction });
    return { _id: session._id, status, supportReview: session.supportReview };
  });
}

module.exports = { serializeSession, startVerification, handleWebhook, decideSupportVerification };
