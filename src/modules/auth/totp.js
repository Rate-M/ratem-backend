const crypto = require('node:crypto');

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateSecret() {
  const bits = [...crypto.randomBytes(20)].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{5}/g).map((part) => alphabet[parseInt(part, 2)]).join('');
}

function keyForSecret() {
  return crypto.createHmac('sha256', process.env.TOTP_ENCRYPTION_KEY || process.env.JWT_SECRET)
    .update('rateandrated:totp-encryption').digest();
}

function encryptSecret(secret) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyForSecret(), nonce);
  const encrypted = Buffer.concat([cipher.update(secret, 'ascii'), cipher.final()]);
  return [nonce, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
}

function decryptSecret(value) {
  const [nonce, tag, encrypted] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyForSecret(), nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('ascii');
}

function codeAt(secret, step) {
  const bits = [...secret].map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((part) => parseInt(part, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function verifyCode(secret, code, now = Date.now()) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / 30_000);
  return [step, step - 1, step + 1].find((candidate) =>
    candidate >= 0 && crypto.timingSafeEqual(Buffer.from(codeAt(secret, candidate)), Buffer.from(code))
  ) ?? null;
}

module.exports = { generateSecret, encryptSecret, decryptSecret, verifyCode };
