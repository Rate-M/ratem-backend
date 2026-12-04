const os = require('node:os');
const { randomBytes, createHash } = require('node:crypto');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.JWT_EXPIRES_IN = '1h';
const apiPort = Number(process.env.RATEM_LOCAL_API_PORT || 4300);
const webPort = Number(process.env.RATEM_LOCAL_WEB_PORT || 4173);
process.env.CLIENT_URL = `http://127.0.0.1:${webPort}`;

if (process.env.RATEM_LOCAL_SMTP === 'true') {
  const { readFileSync } = require('node:fs');
  const { resolve } = require('node:path');
  const { parse } = require('dotenv');
  const config = parse(readFileSync(resolve(__dirname, '../.env')));
  for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM']) {
    process.env[key] = config[key] ?? '';
  }
}

const { createServer } = require('node:http');
const app = require('../src/app');
const { attachSocketServer } = require('../src/realtime/socket');
const User = require('../src/modules/users/user.model');
const Place = require('../src/modules/places/place.model');
const Profile = require('../src/modules/profiles/profile.model');
const Match = require('../src/modules/matches/match.model');
const DateInvitation = require('../src/modules/dates/date-invitation.model');

let replica;
let server;
// Igual que src/server.js: el chat en tiempo real necesita Socket.IO sobre el mismo servidor HTTP.
function listen() {
  const httpServer = createServer(app);
  app.set('socketServer', attachSocketServer(httpServer));
  return httpServer.listen(apiPort, '127.0.0.1');
}
async function stop() {
  server?.close();
  await mongoose.disconnect();
  await replica?.stop();
}

async function start() {
  if (process.env.RATEM_LOCAL_EXISTING_MONGO) {
    await mongoose.connect(process.env.RATEM_LOCAL_EXISTING_MONGO, { runtimeAdapters: { os } });
    server = listen();
    return;
  }

  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri(), { runtimeAdapters: { os } });
  const passwordHash = await bcrypt.hash('Pruebas-RateM-2026!', 10);
  const [, , first, second] = await User.create([
    {
      email: 'solicitud@example.test',
      emailVerified: false,
      emailVerificationTokenHash: createHash('sha256').update('a'.repeat(64)).digest('hex'),
      emailVerificationExpires: new Date(Date.now() + 3600000),
    },
    { email: 'soporte@example.test', role: 'moderator', verificationStatus: 'approved' },
    { email: 'cita-a@example.test', verificationStatus: 'approved' },
    { email: 'cita-b@example.test', verificationStatus: 'approved' },
  ].map((account) => ({ emailVerified: true, ...account, passwordHash })));
  const location = { type: 'Point', coordinates: [-103.44, 25.54] };
  const place = await Place.create({
    name: 'Café de prueba', category: 'cafe', address: 'Dir. de prueba',
    source: 'community', status: 'approved', location,
  });
  await Place.create({
    name: 'Mirador lejano', category: 'parque', address: 'Monterrey, Nuevo León',
    source: 'community', status: 'approved', location: { type: 'Point', coordinates: [-100.31, 25.68] },
  });
  await Place.init();
  await Profile.create({
    user: first._id, name: 'Cuenta de prueba', birthDate: '1995-06-05',
    gender: 'no_binario', interestedIn: ['no_binario'], lookingFor: 'amistad',
    photos: ['/uploads/profiles/test.jpg'], location,
  });
  const match = await Match.create({ userA: first._id, userB: second._id });
  await DateInvitation.create({
    match: match._id, sender: first._id, recipient: second._id, status: 'accepted',
    placeId: String(place._id), placeName: place.name, coordinates: location.coordinates,
    startsAt: new Date(),
  });
  server = listen();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void stop());
}
start().catch(async (error) => {
  console.error(error);
  await stop();
  process.exitCode = 1;
});
