const path = require('node:path');
const multer = require('multer');
const { savePhotos, deletePhotos } = require('../profiles/photo.service');

const MAX_PLACE_PHOTOS = 3;
const placePhotoDirectory = path.resolve('uploads', 'places');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: MAX_PLACE_PHOTOS, fileSize: 5 * 1024 * 1024, fields: 6, fieldSize: 1024 },
}).array('photos', MAX_PLACE_PHOTOS);

function uploadPlacePhotos(req, res, next) {
  upload(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ message: 'Cada foto debe pesar máximo 5 MB.' });
    if (['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(error?.code)) {
      return res.status(400).json({ message: 'Puedes adjuntar hasta tres fotos del lugar.' });
    }
    return next(error);
  });
}

async function withPlacePhotos(files, save) {
  if (!files?.length) return save([]);
  const filenames = await savePhotos(files, placePhotoDirectory);
  try {
    const result = await save(filenames);
    if (result) return result;
  } catch (error) {
    await deletePhotos(filenames, placePhotoDirectory);
    throw error;
  }
  await deletePhotos(filenames, placePhotoDirectory);
  return null;
}

function roomForPhotos(count) {
  return count ? { ['photos.' + (MAX_PLACE_PHOTOS - count)]: { $exists: false } } : {};
}

module.exports = { placePhotoDirectory, uploadPlacePhotos, withPlacePhotos, roomForPhotos };
