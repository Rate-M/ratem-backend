const path = require('node:path');
const multer = require('multer');
const { savePhotos, deletePhotos } = require('../profiles/photo.service');

// Las fotos del chat son privadas: no se sirven desde /uploads, solo por la ruta autenticada del mensaje.
const messagePhotoDirectory = path.resolve('uploads', 'messages');
const PHOTO_FILENAME = /^[a-f0-9-]{36}\.(?:jpg|png)$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 5 * 1024 * 1024, fields: 4, fieldSize: 2048 * 4 },
}).single('photo');

function uploadMessagePhoto(req, res, next) {
  upload(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ message: 'La foto debe pesar máximo 5 MB.' });
    if (['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(error?.code)) {
      return res.status(400).json({ message: 'Envía una sola foto en el campo photo.' });
    }
    if (error?.code === 'LIMIT_FIELD_COUNT' || error?.code === 'LIMIT_FIELD_VALUE') {
      return res.status(400).json({ message: 'Envía solo clientMessageId, text, replyTo y viewOnce con la foto.' });
    }
    if (error) return next(error);
    if (!req.file) return res.status(400).json({ message: 'Adjunta una foto JPG o PNG.' });
    if (!['image/jpeg', 'image/png'].includes(req.file.mimetype)) {
      return res.status(400).json({ message: 'Solo se permiten fotos JPG o PNG.' });
    }
    return next();
  });
}

async function saveMessagePhoto(file) {
  const [filename] = await savePhotos([file], messagePhotoDirectory);
  return filename;
}

async function deleteMessagePhotos(filenames) {
  const valid = filenames.filter((filename) => typeof filename === 'string' && PHOTO_FILENAME.test(filename));
  if (valid.length) await deletePhotos(valid, messagePhotoDirectory);
}

// Borra los archivos de fotos de una vez ya abiertas o caducadas. El mensaje se conserva sin foto.
async function purgeExpiredMessagePhotos(now = new Date(), batchSize = 200) {
  const Message = require('./message.model');
  const rows = await Message.find({ photoPurgeAt: { $lte: now }, photo: { $exists: true } })
    .select('photo').limit(batchSize).lean();
  for (const row of rows) {
    await deleteMessagePhotos([row.photo]);
    await Message.updateOne({ _id: row._id, photo: row.photo, photoPurgeAt: { $lte: now } }, { $unset: { photo: 1, photoPurgeAt: 1 } });
  }
  return rows.length;
}

function startMessagePhotoPurge() {
  const cron = require('node-cron');
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      while (await purgeExpiredMessagePhotos() === 200);
    } catch (error) {
      console.error('Error al purgar fotos de una vez:', error.message);
    } finally {
      running = false;
    }
  }
  run();
  return cron.schedule('17 * * * *', run);
}

module.exports = {
  messagePhotoDirectory, PHOTO_FILENAME, uploadMessagePhoto, saveMessagePhoto, deleteMessagePhotos,
  purgeExpiredMessagePhotos, startMessagePhotoPurge,
};
