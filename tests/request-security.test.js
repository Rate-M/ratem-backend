const request = require('supertest');
const app = require('../src/app');

test('rechaza claves de operadores antes de llegar al flujo de login', async () => {
  await request(app).post('/api/auth/login')
    .send({ email: { $ne: null }, password: 'fixture' })
    .expect(400, { message: 'La solicitud contiene campos inválidos' });
});

test('rechaza un origen ajeno para solicitudes que cambian estado', async () => {
  await request(app).post('/api/auth/login')
    .set('Origin', 'https://externo.example.test')
    .send({})
    .expect(403, { message: 'Origen de la solicitud no autorizado' });
});

test('permite consultar salud y entrega encabezados de seguridad', async () => {
  const response = await request(app).get('/api/health').expect(200, { status: 'ok' });
  expect(response.headers['content-security-policy']).toContain("default-src 'self'");
  expect(response.headers['x-content-type-options']).toBe('nosniff');
});
