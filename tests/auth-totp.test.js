const os = require('os');
const { createHmac } = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const bcrypt = require('bcrypt');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/modules/users/user.model');
const { encryptSecret, verifyCode } = require('../src/modules/auth/totp');

const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const password = 'PruebaOTP12345';
let mongo;

function rfcSecretCode(step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', '12345678901234567890').update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'totp-integration-key';
  process.env.JWT_EXPIRES_IN = '1h';
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { runtimeAdapters: { os } });
  await User.init();
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('Acepta el vector SHA-1 de RFC 6238 reducido a seis dígitos', () => {
  expect(verifyCode(rfcSecret, '287082', 59_000)).toBe(1);
  expect(verifyCode(rfcSecret, '287082', 180_000)).toBeNull();
});

test('Activa TOTP, invalida la sesión previa y consume un código de recuperación una sola vez', async () => {
  const user = await User.create({
    email: 'totp@example.com', passwordHash: await bcrypt.hash(password, 4), verificationStatus: 'approved',
  });
  const client = request(app);
  const login = () => client.post('/api/auth/login').send({ email: user.email, password });
  const previous = await login().expect(200);
  const auth = `Bearer ${previous.body.token}`;
  const setup = await client.post('/api/auth/mfa/setup').set('Authorization', auth).send({ password }).expect(200);
  expect(setup.headers['cache-control']).toBe('no-store');
  const uri = new URL(setup.body.uri);
  expect(uri.protocol).toBe('otpauth:');
  expect(uri.searchParams.get('secret')).toBe(setup.body.secret);
  await User.updateOne({ _id: user._id }, { mfaSetupSecret: encryptSecret(rfcSecret) });

  const currentTime = Date.now;
  const step = Math.floor(currentTime() / 30_000);
  const initialCode = rfcSecretCode(step);
  Date.now = () => step * 30_000 + 15_000;
  let activated;
  try {
    const session = await login().expect(200);
    activated = await client.post('/api/auth/mfa/enable')
      .set('Authorization', `Bearer ${session.body.token}`).send({ code: initialCode }).expect(200);
    const pending = await login().expect(202);
    expect(pending.body.token).toBeUndefined();
    await client.post('/api/auth/login/totp').send({ challenge: pending.body.challenge, code: initialCode }).expect(401);
    Date.now = () => (step + 1) * 30_000 + 15_000;
    await client.post('/api/auth/login/totp').send({ challenge: pending.body.challenge, code: rfcSecretCode(step + 1) }).expect(200);
  } finally {
    Date.now = currentTime;
  }

  expect(activated.body.recoveryCodes).toHaveLength(8);
  await client.get('/api/auth/mfa').set('Authorization', auth).expect(401);
  const code = activated.body.recoveryCodes[0];
  const first = await login().expect(202);
  const verified = await client.post('/api/auth/login/totp').send({ challenge: first.body.challenge, code }).expect(200);
  await client.get('/api/auth/mfa').set('Authorization', `Bearer ${verified.body.token}`).expect(200, { enabled: true });
  const retry = await login().expect(202);
  await client.post('/api/auth/login/totp').send({ challenge: retry.body.challenge, code }).expect(401);
});
