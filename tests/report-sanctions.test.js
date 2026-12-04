const os = require('os');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const User = require('../src/modules/users/user.model');
const Report = require('../src/modules/moderation/report.model');

process.env.JWT_SECRET = 'report-sanctions-test';
let server;

beforeAll(async () => {
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(server.getUri(), { runtimeAdapters: { os } });
  await Promise.all([Report.init(), User.init()]);
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (server) await server.stop();
});

test('Una sola acción por reporte queda registrada en ambos historiales', async () => {
  const [admin, target] = await User.create([
    { email: 'moderacion@example.com', passwordHash: 'test', role: 'admin' },
    { email: 'reportado@example.com', passwordHash: 'test' },
  ]);
  const report = await Report.create({
    reporter: admin._id, reportedUser: target._id, target: target._id,
    type: 'profile', reason: 'Reporte de prueba', status: 'resolved',
  });
  const auth = 'Bearer ' + jwt.sign({ sub: String(admin._id) }, process.env.JWT_SECRET);
  const path = '/api/moderation/reports/' + report._id;
  const submit = () => request(app).post(path + '/sanction').set('Authorization', auth)
    .send({ action: 'suspend', days: 3, reason: 'Motivo de prueba' });
  const responses = await Promise.all([submit(), submit()]);
  expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
  const detail = await request(app).get(path).set('Authorization', auth).expect(200);
  expect(detail.body).toMatchObject({
    status: 'resolved',
    sanction: { action: 'suspend', days: 3, note: 'Motivo de prueba', actor: String(admin._id) },
  });
  const account = await User.findById(target._id).select('+moderationHistory');
  expect(account.moderationHistory).toHaveLength(1);
  expect(account.moderationHistory[0]).toMatchObject({ state: 'suspend', note: 'Motivo de prueba' });
  expect(account.suspendedUntil.getTime()).toBeGreaterThan(Date.now());
});
