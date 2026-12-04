const { createHash, randomBytes } = require('node:crypto');
const bcrypt = require('bcrypt');
const Invitation = require('./support-invitation.model');
const User = require('../users/user.model');
const { availableAccount } = require('../users/account-status');
const { sendSupportInvitation } = require('../../config/mail');
const { recordConsents } = require('../consents/consent.service');

function fail(message, status) {
  throw Object.assign(new Error(message), { status });
}

function hash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function canInviteSupport(account) {
  return account?.role === 'admin' || (account?.role === 'moderator' && account.canInviteSupport === true);
}

async function inviteSupport(account, email) {
  if (!canInviteSupport(account)) fail('Tu cuenta no puede invitar a Soporte.', 403);
  if (await User.exists({ email })) fail('Ya existe una cuenta con ese correo.', 409);

  const token = randomBytes(32).toString('hex');
  const tokenHash = hash(token);
  const now = new Date();
  await Invitation.deleteOne({ email, expiresAt: { $lte: now } });
  try {
    await Invitation.create({
      email, tokenHash, invitedBy: account._id,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    });
  } catch (error) {
    if (error.code === 11000) fail('Ya hay una invitación pendiente para ese correo.', 409);
    throw error;
  }

  try {
    await sendSupportInvitation(email, token);
  } catch {
    await Invitation.deleteOne({ tokenHash });
    fail('No pudimos enviar la invitación. Intenta de nuevo.', 503);
  }
}

async function acceptSupportInvitation({ token, password, acceptPrivacy, acceptTerms }) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
    typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72 ||
    acceptPrivacy !== true || acceptTerms !== true) {
    fail('Revisa el enlace, la contraseña y tu aceptación de los términos.', 400);
  }

  const tokenHash = hash(token);
  const query = () => ({ tokenHash, expiresAt: { $gt: new Date() } });
  if (!await Invitation.exists(query())) fail('La invitación venció o ya fue usada.', 410);
  const passwordHash = await bcrypt.hash(password, 12);

  try {
    await Invitation.db.transaction(async (session) => {
      const invite = await Invitation.findOneAndDelete(query(), { session });
      if (!invite) fail('La invitación venció o ya fue usada.', 410);

      const issuer = await User.findOne({
        _id: invite.invitedBy, deletionRequestedAt: null, ...availableAccount(),
      }).session(session);
      if (!canInviteSupport(issuer)) fail('La invitación ya no está disponible.', 410);

      const [account] = await User.create([{
        email: invite.email, passwordHash, emailVerified: true, role: 'moderator',
        roleHistory: [{ actor: issuer._id, role: 'moderator', at: new Date() }],
      }], { session });
      await recordConsents(account._id, ['privacy', 'terms'], session);
    });
  } catch (error) {
    if (error.code === 11000) fail('Ya hay una cuenta para este correo.', 409);
    throw error;
  }
}

module.exports = { canInviteSupport, inviteSupport, acceptSupportInvitation };
