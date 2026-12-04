// El límite por minuto se prueba aparte; aquí se acumularía entre pruebas del mismo servidor.
jest.mock('express-rate-limit', () => () => (req, res, next) => next());
jest.mock('../src/modules/users/block.model', () => ({ hasBlock: async () => false }));
jest.mock('../src/modules/users/user.model', () => ({ findById: jest.fn(), countDocuments: jest.fn() }));
jest.mock('../src/modules/matches/match.model', () => ({ findOne: jest.fn() }));
jest.mock('../src/modules/messages/message.model', () => ({
  create: jest.fn(), findOne: jest.fn(), find: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn(),
}));

const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const User = require('../src/modules/users/user.model');
const Match = require('../src/modules/matches/match.model');
const Message = require('../src/modules/messages/message.model');

process.env.JWT_SECRET = 'chat-photos-test-secret';
const a = '507f1f77bcf86cd799439011';
const b = '507f1f77bcf86cd799439012';
const c = '507f1f77bcf86cd799439013';
const matchId = '507f1f77bcf86cd799439099';
const token = (sub) => jwt.sign({ sub }, process.env.JWT_SECRET, { expiresIn: '1h' });
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('contenido de prueba')]);
let app;
let directory;
let photoDirectory;
let stored;
let emitted;

// Devuelve un valor que funciona igual con await directo o con .select().lean().
function query(find) {
  const chain = { select: () => chain, lean: async () => find(), then: (resolve, reject) => Promise.resolve(find()).then(resolve, reject) };
  return chain;
}

function same(row, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (value === null) return row[key] == null;
    if (value instanceof Date) return row[key]?.getTime() === value.getTime();
    if (value && typeof value === 'object' && '$exists' in value) return Boolean(row[key]) === value.$exists;
    if (value && typeof value === 'object' && '$type' in value) return row[key] instanceof Date;
    if (value && typeof value === 'object' && '$lte' in value) return row[key] instanceof Date && row[key] <= value.$lte;
    return String(row[key]) === String(value);
  });
}

function update(row, change) {
  Object.assign(row, change.$set ?? {});
  for (const key of Object.keys(change.$unset ?? {})) delete row[key];
  for (const [key, value] of Object.entries(change.$max ?? {})) if (!(row[key] >= value)) row[key] = value;
}

beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ratem-chat-photos-'));
  const originalCwd = process.cwd();
  try {
    process.chdir(directory);
    app = require('../src/app');
    photoDirectory = require('../src/modules/messages/message-photos').messagePhotoDirectory;
  } finally {
    process.chdir(originalCwd);
  }
});
afterAll(async () => {
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

beforeEach(async () => {
  jest.resetAllMocks();
  await fs.rm(photoDirectory, { recursive: true, force: true });
  stored = [];
  emitted = [];
  app.set('socketServer', { to: (rooms) => ({ emit: (event, payload) => emitted.push({ rooms, event, payload }) }) });
  User.findById.mockResolvedValue({ verificationStatus: 'approved' });
  User.countDocuments.mockResolvedValue(2);
  Match.findOne.mockImplementation(async (filter) => filter._id === matchId &&
    filter.$or.some((item) => item.userA === a || item.userB === b)
    ? { _id: matchId, userA: a, userB: b, status: 'active' } : null);
  Message.create.mockImplementation(async (data) => {
    if (stored.some((row) => row.sender === data.sender && row.clientMessageId === data.clientMessageId)) {
      throw Object.assign(new Error('Duplicado'), { code: 11000 });
    }
    const row = { _id: String(stored.length + 1).padStart(24, '0'), ...data, createdAt: new Date() };
    stored.push(row);
    return row;
  });
  Message.findOne.mockImplementation((filter) => query(() => stored.find((row) => same(row, filter))));
  Message.findOneAndUpdate.mockImplementation((filter, change) => query(() => {
    const row = stored.find((item) => same(item, filter));
    if (row) update(row, change);
    return row ? { ...row } : null;
  }));
  Message.updateOne.mockImplementation(async (filter, change) => {
    const row = stored.find((item) => same(item, filter));
    if (row) update(row, change);
    return { modifiedCount: row ? 1 : 0 };
  });
  Message.find.mockImplementation((filter) => {
    const chain = { select: () => chain, limit: () => chain, lean: async () => stored.filter((row) => same(row, filter)) };
    return chain;
  });
});

function sendPhoto(user, fields = {}, file = png, filename = 'foto.png', contentType = 'image/png') {
  const req = request(app).post(`/api/matches/${matchId}/messages/photo`).set('Authorization', `Bearer ${token(user)}`);
  for (const [key, value] of Object.entries({ clientMessageId: 'foto-1', ...fields })) req.field(key, value);
  return file ? req.attach('photo', file, { filename, contentType }) : req;
}

test('Envía una foto con pie, la guarda en privado y la difunde a ambas personas', async () => {
  const res = await sendPhoto(a, { text: '  Mira esta vista  ' });
  expect(res.status).toBe(201);
  expect(res.body.message).toMatchObject({ senderId: a, recipientId: b, text: 'Mira esta vista', photo: true });
  expect(stored[0].photo).toMatch(/^[a-f0-9-]{36}\.png$/);
  expect(await fs.readdir(photoDirectory)).toEqual([stored[0].photo]);
  expect(emitted).toHaveLength(1);
  expect(emitted[0]).toMatchObject({ rooms: [`user:${a}`, `user:${b}`], event: 'message:new' });
  expect(JSON.parse(JSON.stringify(emitted[0].payload))).toEqual(res.body.message);
});

test('Permite una foto sin texto y exige la foto en esta ruta', async () => {
  const photoOnly = await sendPhoto(a);
  expect(photoOnly.status).toBe(201);
  expect(photoOnly.body.message).toMatchObject({ text: '', photo: true });
  const missing = await sendPhoto(a, { clientMessageId: 'sin-foto', text: 'Hola' }, null);
  expect(missing.status).toBe(400);
  expect(stored).toHaveLength(1);
});

test('Solo las dos personas del match pueden descargar la foto', async () => {
  const sent = await sendPhoto(a);
  const url = `/api/matches/${matchId}/messages/${sent.body.message.id}/photo`;
  const recipient = await request(app).get(url).set('Authorization', `Bearer ${token(b)}`).buffer(true)
    .parse((res, done) => { const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => done(null, Buffer.concat(chunks))); });
  expect(recipient.status).toBe(200);
  expect(recipient.headers['cache-control']).toBe('private, no-store');
  expect(Buffer.compare(recipient.body, png)).toBe(0);
  expect((await request(app).get(url).set('Authorization', `Bearer ${token(c)}`)).status).toBe(404);
  expect((await request(app).get(url)).status).toBe(401);
  expect((await request(app).get(`/uploads/messages/${stored[0].photo}`)).status).toBe(404);
});

test('Rechaza archivos que no son JPG o PNG sin dejar nada en disco', async () => {
  const fake = await sendPhoto(a, {}, Buffer.from('GIF89a falso'), 'foto.png', 'image/png');
  expect(fake.status).toBe(400);
  const gif = await sendPhoto(a, {}, Buffer.from('GIF89a'), 'foto.gif', 'image/gif');
  expect(gif.status).toBe(400);
  expect(stored).toEqual([]);
  expect(await fs.readdir(photoDirectory).catch(() => [])).toEqual([]);
});

test('Un reintento con el mismo identificador no duplica el mensaje ni el archivo', async () => {
  const first = await sendPhoto(a, { text: 'Hola' });
  const retry = await sendPhoto(a, { text: 'Hola' });
  expect(retry.status).toBe(201);
  expect(retry.body.message.id).toBe(first.body.message.id);
  expect(stored).toHaveLength(1);
  expect(await fs.readdir(photoDirectory)).toEqual([stored[0].photo]);
});

test('Una cuenta ajena al match no puede enviar fotos y su archivo se descarta', async () => {
  const res = await sendPhoto(c);
  expect(res.status).toBe(404);
  expect(stored).toEqual([]);
  expect(await fs.readdir(photoDirectory).catch(() => [])).toEqual([]);
});

test('Responder a una foto cita «Foto» cuando no tiene texto', async () => {
  const sent = await sendPhoto(a);
  const reply = await sendPhoto(b, { clientMessageId: 'respuesta', text: 'Qué bonita', replyTo: sent.body.message.id });
  expect(reply.status).toBe(201);
  expect(reply.body.message.reply).toEqual({ messageId: sent.body.message.id, senderId: a, text: 'Foto' });
});

function download(user, messageId) {
  return request(app).get(`/api/matches/${matchId}/messages/${messageId}/photo`).set('Authorization', `Bearer ${token(user)}`);
}

describe('Fotos de una vez', () => {
  test('Se envían marcadas y caducan a los 14 días si nadie las abre', async () => {
    const before = Date.now();
    const res = await sendPhoto(a, { viewOnce: 'true' });
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({ photo: true, viewOnce: { opened: false, expired: false } });
    const days = (stored[0].photoPurgeAt.getTime() - before) / 86400000;
    expect(days).toBeGreaterThanOrEqual(14);
    expect(days).toBeLessThan(14.01);
  });

  test('Solo quien la recibe la abre, una sola vez, y quien la envía ve que se abrió', async () => {
    const sent = await sendPhoto(a, { viewOnce: 'true' });
    const id = sent.body.message.id;
    const own = await download(a, id);
    expect(own.status).toBe(403);
    expect(stored[0].viewedAt).toBeUndefined();

    await request(app).head(`/api/matches/${matchId}/messages/${id}/photo`)
      .set('Authorization', `Bearer ${token(b)}`).expect(405);
    expect(stored[0].viewedAt).toBeUndefined();

    const first = await download(b, id);
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('private, no-store');
    expect(stored[0].viewedAt).toBeInstanceOf(Date);
    const update = emitted.find((item) => item.event === 'message:updated');
    expect(update.rooms).toEqual([`user:${a}`, `user:${b}`]);
    expect(update.payload.viewOnce).toEqual({ opened: true, expired: false });

    const second = await download(b, id);
    expect(second.status).toBe(410);
    expect(second.body.message).toBe('Ya abriste esta foto');
  });

  test('Dos aperturas simultáneas solo entregan la foto una vez', async () => {
    const sent = await sendPhoto(a, { viewOnce: 'true' });
    const results = await Promise.all([download(b, sent.body.message.id), download(b, sent.body.message.id)]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 410]);
  });

  test('La purga borra el archivo abierto y el historial lo sigue mostrando como abierto', async () => {
    const { purgeExpiredMessagePhotos } = require('../src/modules/messages/message-photos');
    const { serializeMessage } = require('../src/modules/messages/message.service');
    const sent = await sendPhoto(a, { viewOnce: 'true' });
    await download(b, sent.body.message.id);
    const openedDays = (stored[0].photoPurgeAt.getTime() - stored[0].viewedAt.getTime()) / 86400000;
    expect(openedDays).toBe(7);
    expect(await purgeExpiredMessagePhotos(new Date())).toBe(0);
    expect(await purgeExpiredMessagePhotos(new Date(Date.now() + 8 * 86400000))).toBe(1);
    expect(stored[0].photo).toBeUndefined();
    expect(await fs.readdir(photoDirectory)).toEqual([]);
    expect(serializeMessage(stored[0]).viewOnce).toEqual({ opened: true, expired: false });
  });

  test('Una foto caducada sin abrir ya no se puede abrir', async () => {
    const { purgeExpiredMessagePhotos } = require('../src/modules/messages/message-photos');
    const sent = await sendPhoto(a, { viewOnce: 'true' });
    expect(await purgeExpiredMessagePhotos(new Date(Date.now() + 15 * 86400000))).toBe(1);
    const res = await download(b, sent.body.message.id);
    expect(res.status).toBe(410);
    expect(res.body.message).toBe('Esta foto caducó sin abrirse');
  });

  test('Rechaza valores inválidos y no acepta viewOnce en mensajes de texto', async () => {
    expect((await sendPhoto(a, { viewOnce: 'quizas' })).status).toBe(400);
    const { sendMessage } = require('../src/modules/messages/message.service');
    await expect(sendMessage(a, { matchId, clientMessageId: 'texto', text: 'Hola', viewOnce: true }))
      .rejects.toMatchObject({ status: 400 });
    expect(stored).toEqual([]);
  });

  test('Responder a una foto de una vez sin texto la cita como «Foto de una vez»', async () => {
    const sent = await sendPhoto(a, { viewOnce: 'true' });
    const reply = await sendPhoto(b, { clientMessageId: 'respuesta', replyTo: sent.body.message.id });
    expect(reply.body.message.reply.text).toBe('Foto de una vez');
  });
});
