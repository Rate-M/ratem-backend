jest.mock('../src/config/mail', () => ({ sendSupportInvitation: jest.fn() }));

const os = require('node:os');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/modules/users/user.model');
const Invitation = require('../src/modules/moderation/support-invitation.model');
const Consent = require('../src/modules/consents/consent.model');
const { sendSupportInvitation } = require('../src/config/mail');

let replica;
beforeAll(async () => {
  process.env.JWT_SECRET = 'support-invitations-test';
  process.env.JWT_EXPIRES_IN = '1h';
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri(), { runtimeAdapters: { os } });
  await Promise.all([User.init(), Invitation.init(), Consent.init()]);
}, 600000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

test('solo Soporte autorizado invita y el enlace activa una cuenta una sola vez', async () => {
  const [manager, moderator] = await User.create([
    { email: 'manager@example.test', passwordHash: 'hash', role: 'moderator', canInviteSupport: true },
    { email: 'staff@example.test', passwordHash: 'hash', role: 'moderator' },
  ]);
  const bearer = (user) => 'Bearer ' + jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  const email = 'new-staff@example.test';
  const invite = (actor) => request(app).post('/api/moderation/support-invitations')
    .set('Authorization', bearer(actor)).send({ email });
  const password = 'SoloPruebas-2026!';
  await invite(moderator).expect(403);
  await invite(manager).expect(201);
  await invite(manager).expect(409);
  expect(sendSupportInvitation).toHaveBeenCalledTimes(1);
  const [recipient, token] = sendSupportInvitation.mock.calls[0];
  expect(recipient).toBe(email);
  expect(await Invitation.exists({ tokenHash: token })).toBeNull();
  expect(await User.exists({ email })).toBeNull();

  const activate = () => request(app).post('/api/auth/support-invitations/accept')
    .send({ token, password, acceptPrivacy: true, acceptTerms: true });
  await activate().expect(201);
  await activate().expect(410);

  const user = await User.findOne({ email }).select('+roleHistory').lean();
  expect(user).toMatchObject({ role: 'moderator', emailVerified: true, canInviteSupport: false });
  expect(user.roleHistory[0]).toMatchObject({ actor: manager._id, role: 'moderator' });
  expect(await Consent.countDocuments({ user: user._id })).toBe(2);
  const login = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
  expect(login.body.user).toMatchObject({ role: 'moderator', canInviteSupport: false });
  await invite(user).expect(403);
}, 30000);
