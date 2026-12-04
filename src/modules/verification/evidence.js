const multer = require('multer');

const slots = ['front', 'back', 'selfie'];
const uploadEvidence = multer({
  storage: multer.memoryStorage(),
  limits: { files: 3, fileSize: 2 * 1024 * 1024, fields: 1, fieldSize: 32 },
}).fields(slots.map((name) => ({ name, maxCount: 1 })));

function parseEvidence(type, files = {}) {
  const expected = type === 'passport' ? ['front', 'selfie'] : slots;
  const supported = ['ine', 'passport', 'driver_license'].includes(type);
  if (!supported || Object.keys(files).length !== expected.length || !expected.every((slot) => {
    const file = files[slot]?.[0];
    return file?.mimetype === 'image/jpeg' && file.buffer.length > 4 &&
      file.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) &&
      file.buffer.subarray(-2).equals(Buffer.from([0xff, 0xd9]));
  })) {
    const error = new Error('Envía todas las fotos requeridas en JPEG.');
    error.status = 400;
    throw error;
  }
  return Object.fromEntries(expected.map((slot) => [slot, files[slot][0].buffer]));
}

module.exports = { slots, uploadEvidence, parseEvidence };
