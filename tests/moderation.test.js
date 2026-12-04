const os = require('os');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/modules/users/user.model');
const Message = require('../src/modules/messages/message.model');
const Place = require('../src/modules/places/place.model');
const Verification = require('../src/modules/verification/verification.model');
const Report = require('../src/modules/moderation/report.model');

let server;
beforeAll(async () => {
  process.env.JWT_SECRET = 'moderation-test-secret';
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { runtimeAdapters: { os } });
  await Promise.all([User.init(), Message.init(), Report.init(), Place.init(), Verification.init()]);
}, 600000);

afterAll(async () => {
  await mongoose.disconnect();
  if (server) await server.stop();
});

test('solo soporte ve el mensaje reportado y solo administración cambia su rol', async () => {
  const [sender, reporter, staff, admin] = await User.insertMany(
    ['user', 'user', 'user', 'admin'].map((role, i) => ({
      role, email: i + '@example.com', passwordHash: 'hash', emailVerified: true, verificationStatus: 'approved',
    }))
  );
  const auth = (user) => 'Bearer ' + jwt.sign({ sub: String(user._id), role: 'admin' }, process.env.JWT_SECRET);
  const client = request(app);
  const match = new mongoose.Types.ObjectId();
  const [reported, unreported] = await Message.insertMany(['reportado', 'privado'].map((text) => ({
    match, sender: sender._id, recipient: reporter._id, text, clientMessageId: text,
  })));
  const path = '/api/moderation/reports';
  const rolePath = '/api/moderation/users/' + staff._id + '/role';
  const report = (user, target) => client.post('/api/reports').set('Authorization', auth(user))
    .send({ type: 'message', targetId: String(target._id), reason: 'Acoso' });
  await report(staff, unreported).expect(404);
  const created = await report(reporter, reported).expect(201);
  await report(reporter, reported).expect(409);

  await client.get(path).set('Authorization', auth(staff)).expect(403);
  await client.patch(rolePath).set('Authorization', auth(admin)).send({ role: 'moderator' }).expect(200);
  await client.patch(rolePath).set('Authorization', auth(staff)).send({ role: 'user' }).expect(403);
  const list = await client.get(path + '?type=message').set('Authorization', auth(staff)).expect(200);
  expect(list.body.reports).toHaveLength(1);
  expect(list.body.reports[0]).not.toHaveProperty('content');
  expect(list.body.counts.pending).toBe(1);
  const detailPath = path + '/' + created.body.id;
  const detail = await client.get(detailPath).set('Authorization', auth(staff)).expect(200);
  expect(detail.body.content).toMatchObject({ text: 'reportado' });
  expect(detail.body.reportedAccount).toEqual({
    email: sender.email, status: 'active', verificationStatus: 'approved',
    createdAt: sender.createdAt.toISOString(), priorReports: 0,
  });
  expect(JSON.stringify(detail.body)).not.toContain('privado');
  const action = await client.patch(detailPath).set('Authorization', auth(staff))
    .send({ status: 'resolved', note: 'Revisado' }).expect(200);
  expect(action.body.audit).toMatchObject([{ actor: String(staff._id), status: 'resolved', note: 'Revisado' }]);
  await client.patch(detailPath).set('Authorization', auth(staff)).send({ status: 'resolved' }).expect(409);

  await client.patch(rolePath).set('Authorization', auth(admin)).send({ role: 'user' }).expect(200);
  await client.get(path).set('Authorization', auth(staff)).expect(403);
  const account = await User.findById(staff._id).select('+roleHistory').lean();
  expect(account.roleHistory).toMatchObject([{ role: 'moderator' }, { role: 'user' }]);
});

test('soporte puede ver la foto de un mensaje reportado y una persona usuaria no', async () => {
  const fs = require('fs/promises');
  const pathModule = require('path');
  const { messagePhotoDirectory } = require('../src/modules/messages/message-photos');
  const [sender, reporter, staff] = await User.insertMany(['user', 'user', 'moderator'].map((role, i) => ({
    role, email: 'photo-report-' + i + '@example.com', passwordHash: 'hash', verificationStatus: 'approved',
  })));
  const auth = (user) => 'Bearer ' + jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  const client = request(app);
  const photo = '9b2f6d3a-1c4e-4f8a-b7d2-5e6f7a8b9c0d.png';
  await fs.mkdir(messagePhotoDirectory, { recursive: true });
  await fs.writeFile(pathModule.join(messagePhotoDirectory, photo), 'foto reportada');
  try {
    const message = await Message.create({
      match: new mongoose.Types.ObjectId(), sender: sender._id, recipient: reporter._id, clientMessageId: 'con-foto', photo,
    });
    const created = await client.post('/api/reports').set('Authorization', auth(reporter))
      .send({ type: 'message', targetId: String(message._id), reason: 'Contenido no solicitado' }).expect(201);
    const detail = await client.get('/api/moderation/reports/' + created.body.id).set('Authorization', auth(staff)).expect(200);
    expect(detail.body.content).toMatchObject({ text: '', messagePhoto: true });
    expect(JSON.stringify(detail.body)).not.toContain(photo);
    const photoPath = '/api/moderation/reports/' + created.body.id + '/message-photo';
    const image = await client.get(photoPath).set('Authorization', auth(staff)).expect(200);
    expect(image.headers['cache-control']).toBe('private, no-store');
    await client.get(photoPath).set('Authorization', auth(reporter)).expect(403);
    await expect(Message.create({
      match: new mongoose.Types.ObjectId(), sender: sender._id, recipient: reporter._id, clientMessageId: 'ruta', photo: '../x.png',
    })).rejects.toThrow();
  } finally {
    await fs.rm(pathModule.join(messagePhotoDirectory, photo), { force: true });
  }
});

test('reportar una foto de una vez la conserva 30 días y la purga borra solo las vencidas', async () => {
  const fs = require('fs/promises');
  const pathModule = require('path');
  const { messagePhotoDirectory, purgeExpiredMessagePhotos } = require('../src/modules/messages/message-photos');
  const [sender, reporter, staff] = await User.insertMany(['user', 'user', 'moderator'].map((role, i) => ({
    role, email: 'view-once-' + i + '@example.com', passwordHash: 'hash', verificationStatus: 'approved',
  })));
  const auth = (user) => 'Bearer ' + jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  const reported = 'a1b2c3d4-0000-4000-8000-000000000001.png';
  const expired = 'a1b2c3d4-0000-4000-8000-000000000002.png';
  await fs.mkdir(messagePhotoDirectory, { recursive: true });
  for (const name of [reported, expired]) await fs.writeFile(pathModule.join(messagePhotoDirectory, name), 'foto');
  try {
    const soon = new Date(Date.now() + 60 * 1000);
    const [message, other] = await Message.insertMany([reported, expired].map((photo, i) => ({
      match: new mongoose.Types.ObjectId(), sender: sender._id, recipient: reporter._id, clientMessageId: 'una-vez-' + i,
      photo, viewOnce: true, viewedAt: new Date(), photoPurgeAt: soon,
    })));
    const created = await request(app).post('/api/reports').set('Authorization', auth(reporter))
      .send({ type: 'message', targetId: String(message._id), reason: 'Foto no solicitada' }).expect(201);
    const kept = await Message.findById(message._id).lean();
    expect((kept.photoPurgeAt.getTime() - Date.now()) / 86400000).toBeGreaterThan(29.9);
    const detail = await request(app).get('/api/moderation/reports/' + created.body.id).set('Authorization', auth(staff)).expect(200);
    expect(detail.body.content).toMatchObject({ messagePhoto: true, viewOnce: true });

    await purgeExpiredMessagePhotos(new Date(Date.now() + 2 * 60 * 1000));
    expect((await Message.findById(other._id).lean()).photo).toBeUndefined();
    expect((await Message.findById(message._id).lean()).photo).toBe(reported);
    const files = await fs.readdir(messagePhotoDirectory);
    expect(files).toContain(reported);
    expect(files).not.toContain(expired);
  } finally {
    for (const name of [reported, expired]) await fs.rm(pathModule.join(messagePhotoDirectory, name), { force: true });
  }
});

test('publica propuestas aprobadas, aplica suspensiones y exporta las decisiones sin datos de Didit', async () => {
  const [person, staff, admin] = await User.insertMany(['user', 'moderator', 'admin'].map((role, i) => ({
    role, email: 'support-' + i + '@example.com', passwordHash: 'hash', verificationStatus: 'approved',
  })));
  const auth = (user) => 'Bearer ' + jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  const client = request(app);
  const addressLookup = jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ features: [{
      geometry: { type: 'Point', coordinates: [-103.44, 25.54] },
      properties: { street: 'Av. de prueba', housenumber: '123', city: 'Torreón' },
    }] }),
  });
  try {
    await client.post('/api/places/address-search').set('Authorization', auth(person))
      .send({ address: 'Av. de prueba 123, Torreón' })
      .expect(200, { results: [{ label: 'Av. de prueba 123, Torreón', latitude: 25.54, longitude: -103.44 }] });
    expect(addressLookup).toHaveBeenCalledTimes(1);
  } finally {
    addressLookup.mockRestore();
  }

  const search = () => client.get('/api/places/community?lat=25.54&lng=-103.44').set('Authorization', auth(staff));

  const proposed = await client.post('/api/places/proposals').set('Authorization', auth(person)).send({
    name: 'Café + Centro', address: 'Centro', category: 'cafe', latitude: 25.54, longitude: -103.44,
  }).expect(201);
  expect((await search().expect(200)).body.places).toEqual([]);
  const queue = await client.get('/api/moderation/places?q=%2B&status=pending')
    .set('Authorization', auth(staff)).expect(200);
  expect(queue.body.items).toHaveLength(1);

  await client.patch('/api/moderation/places/' + proposed.body.id).set('Authorization', auth(staff))
    .send({ status: 'approved' }).expect(200);
  expect((await search().expect(200)).body.places).toMatchObject([{ name: 'Café + Centro' }]);

  const userPath = '/api/moderation/users/' + person._id + '/status';
  await client.patch(userPath).set('Authorization', auth(staff)).send({ action: 'suspend', days: 7, reason: '=1+1' }).expect(200);
  const suspended = await client.get('/api/auth/verification-status')
    .set('Authorization', auth(person)).expect(403);
  expect(suspended.body).toMatchObject({ code: 'ACCOUNT_SUSPENDED', permanent: false });
  expect(suspended.body.message).toContain('suspendida hasta');
  expect(Date.parse(suspended.body.suspendedUntil)).toBeGreaterThan(Date.now());
  await client.get('/api/places/community?lat=25.54&lng=-103.44').set('Authorization', auth(person)).expect(403);
  expect((await client.get('/api/moderation/users?status=suspended').set('Authorization', auth(staff)).expect(200))
    .body.items).toMatchObject([{ _id: String(person._id), status: 'suspended' }]);
  await client.patch(userPath).set('Authorization', auth(staff)).send({ action: 'ban', reason: 'motivo' }).expect(403);
  await client.patch(userPath).set('Authorization', auth(admin)).send({ action: 'ban', reason: 'motivo' }).expect(200);
  await client.patch(userPath).set('Authorization', auth(staff)).send({ action: 'restore', reason: 'motivo' }).expect(404);
  await client.patch(userPath).set('Authorization', auth(admin)).send({ action: 'restore', reason: 'motivo' }).expect(200);
  await client.get('/api/places/community?lat=25.54&lng=-103.44').set('Authorization', auth(person)).expect(200);

  const session = await Verification.create({
    user: person._id, provider: 'didit', providerSessionId: 'privado-id', verificationUrl: 'https://privado.example',
  });
  const verification = await client.get('/api/moderation/verifications?user=' + person._id)
    .set('Authorization', auth(staff)).expect(200);
  expect(verification.body.items).toMatchObject([{ status: 'pending' }]);
  expect(JSON.stringify(verification.body)).not.toContain('privado');
  await client.patch('/api/moderation/verifications/' + session._id + '/review')
    .set('Authorization', auth(staff)).send({ note: 'Consultado en el proveedor' }).expect(200);
  expect((await Verification.findById(session._id)).status).toBe('pending');

  const activity = await client.get('/api/moderation/activity').set('Authorization', auth(staff)).expect(200);
  expect(activity.body.items.map((item) => item.action)).toEqual(expect.arrayContaining(['approved', 'suspend', 'ban', 'restore', 'reviewed']));
  const csv = await client.get('/api/moderation/activity?format=csv&category=users')
    .set('Authorization', auth(staff)).expect(200);
  expect(csv.headers['access-control-expose-headers']).toContain('X-Next-Page');
  expect(csv.text).toContain("'=1+1");
  expect(csv.text).not.toContain('Consultado en el proveedor');
});

test('soporte publica, retira y restaura lugares del catálogo', async () => {
  const [staff, person] = await User.insertMany(['moderator', 'user'].map((role) => ({
    role, email: 'place-' + role + '@example.com', passwordHash: 'hash',
    emailVerified: true, verificationStatus: 'approved',
  })));
  const auth = (user) => 'Bearer ' + jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  const client = request(app);
  const catalog = '/api/moderation/places';
  const data = { name: 'Parque de Soporte', address: 'Calle 10, Torreón', category: 'parque', latitude: 25.54, longitude: -103.44 };
  await client.post(catalog).set('Authorization', auth(person)).send(data).expect(403);
  await client.post(catalog).set('Authorization', auth(staff)).send({ ...data, latitude: 100 }).expect(400);
  const { body: { id } } = await client.post(catalog).set('Authorization', auth(staff)).send(data).expect(201);
  const search = () => client.get('/api/places/community?lat=25.54&lng=-103.44&category=parque')
    .set('Authorization', auth(person)).expect(200);
  expect((await search()).body.places).toMatchObject([{ _id: id }]);

  const remove = { status: 'removed', reason: 'Lugar cerrado temporalmente' };
  await client.patch(catalog + '/' + id).set('Authorization', auth(person)).send(remove).expect(403);
  await client.patch(catalog + '/' + id).set('Authorization', auth(staff)).send(remove).expect(200);
  expect((await search()).body.places).toEqual([]);
  expect((await client.get(catalog + '?status=removed').set('Authorization', auth(staff)).expect(200)).body.items)
    .toMatchObject([{ _id: id, status: 'removed', moderation: { actor: String(staff._id), note: remove.reason } }]);
  await client.patch(catalog + '/' + id).set('Authorization', auth(staff)).send(remove).expect(409);
  await client.patch(catalog + '/' + id).set('Authorization', auth(staff)).send({ status: 'approved' }).expect(200);
  expect((await search()).body.places).toMatchObject([{ _id: id }]);
});


test('el catálogo encuentra lugares lejanos aprobados sin pedir coordenadas', async () => {
  const person = await User.create({
    email: 'catalogo@example.test', passwordHash: 'hash', verificationStatus: 'approved',
  });
  const client = request(app);
  const auth = 'Bearer ' + jwt.sign({ sub: String(person._id) }, process.env.JWT_SECRET);
  const [far, hidden] = await Place.create([
    { status: 'approved', name: 'Café Norte (Centro)' }, { status: 'pending', name: 'Café aún pendiente' },
  ].map((data) => ({
    ...data, category: 'cafe', source: 'community', address: 'Monterrey, Nuevo León',
    location: { type: 'Point', coordinates: [-100.31, 25.68] },
  })));
  const base = '/api/places/community';
  const near = await client.get(base).query({ lat: 25.54, lng: -103.44, category: 'cafe' })
    .set('Authorization', auth).expect(200);
  expect(near.body.places.map((place) => place._id)).not.toContain(String(far._id));
  for (const q of ['cafe norte (centro)', 'nuevo leon']) {
    const catalog = await client.get(base + '/catalog').query({ q, category: 'cafe' })
      .set('Authorization', auth).expect(200);
    expect(catalog.body.places).toMatchObject([{ _id: String(far._id) }]);
  }
  await client.get(base + '/' + far._id).set('Authorization', auth).expect(200);
  await client.get(base + '/' + hidden._id).set('Authorization', auth).expect(404);
});

test('solo soporte adjunta fotos, el catálogo las publica y retirarlo oculta su acceso', async () => {
  const [staff, person] = await User.insertMany(['moderator', 'user'].map((role) => ({
    role, email: 'photos-' + role + '@example.com', passwordHash: 'hash', verificationStatus: 'approved',
  })));
  const auth = (user) => 'Bearer ' + jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  const client = request(app);
  const api = '/api/moderation/places';
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9uoAAAAASUVORK5CYII=', 'base64');
  const { deletePhotos } = require('../src/modules/profiles/photo.service');
  const { placePhotoDirectory } = require('../src/modules/places/place-photos');
  const cleanup = [];
  try {
    const place = await client.post(api).set('Authorization', auth(staff))
      .field('name', 'Café con fotos').field('address', 'Torreón').field('category', 'cafe')
      .field('latitude', '25.54').field('longitude', '-103.44').attach('photos', image, 'foto.png').expect(201);
    const id = place.body.id;
    const detail = '/api/places/community/' + id;
    const catalog = await client.get(detail).set('Authorization', auth(person)).expect(200);
    const [filename] = catalog.body.place.photos;
    cleanup.push(filename);
    await client.get(detail + '/photos/' + filename).expect(200).expect('Content-Type', 'image/png');
    await client.post(api + '/' + id + '/photos').set('Authorization', auth(person))
      .attach('photos', image, 'foto.png').expect(403);
    const added = await client.post(api + '/' + id + '/photos').set('Authorization', auth(staff))
      .attach('photos', image, 'foto2.png').attach('photos', image, 'foto3.png').expect(200);
    cleanup.push(...added.body.photos.slice(1));
    expect(added.body.photos).toHaveLength(3);
    await client.post(api + '/' + id + '/photos').set('Authorization', auth(staff))
      .attach('photos', image, 'de-mas.png').expect(409);

    const pending = await client.post('/api/places/proposals').set('Authorization', auth(person))
      .send({ name: 'Parque por revisar', address: 'Torreón', latitude: 25.54, longitude: -103.44, category: 'parque' }).expect(201);
    const approved = await client.patch(api + '/' + pending.body.id).set('Authorization', auth(staff))
      .field('status', 'approved').attach('photos', image, 'parque.png').expect(200);
    cleanup.push(...approved.body.photos);
    expect(approved.body.photos).toHaveLength(1);

    await client.patch(api + '/' + id).set('Authorization', auth(staff))
      .send({ status: 'removed', reason: 'El sitio cerró.' }).expect(200);
    await client.get(detail + '/photos/' + filename).expect(404);
  } finally {
    await deletePhotos(cleanup, placePhotoDirectory);
  }
});
