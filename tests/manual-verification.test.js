const os = require('node:os');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/modules/users/user.model');
const Verification = require('../src/modules/verification/verification.model');
const VerificationArchive = require('../src/modules/verification/verification-archive.model');

let replica;
beforeAll(async () => {
  process.env.JWT_SECRET = 'manual-verification-tests';
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri(), { runtimeAdapters: { os } });
  await Promise.all([User.init(), Verification.init()]);
}, 600000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

test('solo soporte puede decidir y la cuenta refleja el resultado de manera atómica', async () => {
  const [person, staff] = await User.create([
    { email: 'manual@example.com', passwordHash: 'hash' },
    { email: 'support@example.com', passwordHash: 'hash', role: 'moderator' },
  ]);
  const authorization = (account) =>
    'Bearer ' + jwt.sign({ sub: String(account._id) }, process.env.JWT_SECRET);
  const image = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
  const submit = () => request(app).post('/api/verification/sessions')
    .set('Authorization', authorization(person)).field('documentType', 'ine')
    .attach('front', image, 'front.jpg').attach('back', image, 'back.jpg').attach('selfie', image, 'selfie.jpg');
  const statusPath = '/api/verification/sessions/current';
  const status = () => request(app).get(statusPath).set('Authorization', authorization(person));
  await status().expect(200, { status: 'idle' });
  await submit().expect(403, { message: 'Autoriza primero la revisión de tus fotos.' });
  await request(app).post('/api/consents/biometric').set('Authorization', authorization(person)).expect(200);
  const [first, second] = await Promise.all([submit(), submit()]);
  expect([first.status, second.status].sort()).toEqual([200, 201]);
  expect(first.body).toMatchObject({ id: second.body.id, provider: 'support', status: 'pending' });

  await status().expect(200, { status: 'pending' });

  const path = '/api/moderation/verifications/' + first.body.id + '/review';
  const decide = (actor, status) => request(app).patch(path)
    .set('Authorization', authorization(actor)).send({ status, note: 'Revisión completada' });
  const evidencePath = '/api/moderation/verifications/' + first.body.id + '/evidence/front';
  await request(app).get(evidencePath).set('Authorization', authorization(person)).expect(403);
  await request(app).get(evidencePath).set('Authorization', authorization(staff))
    .expect(200).expect('Content-Type', 'image/jpeg').expect('Cache-Control', 'private, no-store');
  await decide(person, 'approved').expect(403);
  await request(app).post('/api/verification/webhook').send({ status: 'approved' }).expect(404);
  await decide(staff, 'rejected').expect(200);
  await status().expect(200, { status: 'rejected' });
  expect((await Verification.findById(first.body.id).select('+evidence')).evidence).toBeUndefined();
  await request(app).get(evidencePath).set('Authorization', authorization(staff)).expect(404);
  await decide(staff, 'approved').expect(409);
  expect((await User.findById(person._id)).verificationStatus).toBe('rejected');

  const retry = await submit().expect(201);
  expect(retry.body.id).not.toBe(first.body.id);
  await request(app).patch('/api/moderation/verifications/' + retry.body.id + '/review')
    .set('Authorization', authorization(staff))
    .send({ status: 'approved', note: 'Identidad y mayoría de edad comprobadas' })
    .expect(200);
  await request(app).get('/api/auth/verification-status').set('Authorization', authorization(person))
    .expect(200, { verificationStatus: 'approved' });
  await submit().expect(409);
}, 30000);

for (const end of ['vence', 'se revoca']) {
  test(`el historial conserva la decisión cuando ${end} el acceso a las fotos`, async () => {
    const [person, staff] = await User.create([
      { email: `${encodeURIComponent(end)}@example.test`, passwordHash: 'hash' },
      { email: `staff-${encodeURIComponent(end)}@example.test`, passwordHash: 'hash', role: 'moderator' },
    ]);
    const auth = (account) => 'Bearer ' + jwt.sign({ sub: String(account._id) }, process.env.JWT_SECRET);
    const api = request(app);
    const image = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
    await api.post('/api/consents/biometric').set('Authorization', auth(person)).expect(200);
    const created = await api.post('/api/verification/sessions').set('Authorization', auth(person))
      .field('documentType', 'ine').field('evidenceRetention', '7d-from-submission')
      .attach('front', image, 'front.jpg').attach('back', image, 'back.jpg').attach('selfie', image, 'selfie.jpg')
      .expect(201);
    const id = created.body.id;
    const path = '/api/moderation/verifications/' + id;
    const before = await Verification.findById(id).lean();
    await api.patch(path + '/review').set('Authorization', auth(staff))
      .send({ status: 'approved', note: 'Identidad comprobada' }).expect(200);
    expect((await VerificationArchive.findById(id)).expiresAt).toEqual(before.evidenceExpiresAt);
    expect((await Verification.findById(id).select('+evidence')).evidence).toBeUndefined();

    const list = () => api.get('/api/moderation/verifications?user=' + person._id)
      .set('Authorization', auth(staff)).expect(200);
    expect((await list()).body.items[0]).toMatchObject({
      status: 'approved', evidenceExpiresAt: before.evidenceExpiresAt.toISOString(),
    });
    const evidence = () => api.get(path + '/evidence/front').set('Authorization', auth(staff));
    await evidence().expect(200).expect('Cache-Control', 'private, no-store');
    await api.get(path + '/evidence/front').set('Authorization', auth(person)).expect(403);
    if (end === 'vence') {
      await VerificationArchive.updateOne({ _id: id }, { expiresAt: new Date(Date.now() - 60_000) });
    } else {
      await api.delete('/api/consents/biometric').set('Authorization', auth(person)).expect(200);
      expect(await VerificationArchive.exists({ _id: id })).toBeNull();
    }
    await evidence().expect(404);
    expect((await list()).body.items[0]).toMatchObject({
      status: 'approved', supportReview: { note: 'Identidad comprobada' },
    });
    expect((await list()).body.items[0].evidenceExpiresAt).toBeUndefined();
  }, 30000);
}
