const { hasBlock } = require('../users/block.model');
const { getPublishedReviews } = require('../reviews/review.service');
const {
  serializeProfile,
  serializePublicProfile,
} = require('./profile.serializer');

const {
  createProfile,
  getMyProfile,
  updateMyProfile,
  updateMyPhotos,
  getPublicProfile,
  updateMyLocation,
  clearLocation,
  updateMyPreferences,
} = require('./profile.service');

async function create(req, res, next) {
  try {
    const profile = await createProfile(
      req.user.id,
      req.body,
      req.files
    );

    res.status(201).json(serializeProfile(profile));
  } catch (error) {
    next(error);
  }
}

async function getMe(req, res, next) {
  try {
    const profile = await getMyProfile(req.user.id);
    res.status(200).json(serializeProfile(profile));
  } catch (error) {
    next(error);
  }
}

async function updateMe(req, res, next) {
  try {
    const profile = await updateMyProfile(
      req.user.id,
      req.body
    );

    res.status(200).json(serializeProfile(profile));
  } catch (error) {
    next(error);
  }
}

async function updatePhotos(req, res, next) {
  try {
    const profile = await updateMyPhotos(req.user.id, req.body, req.files);
    res.status(200).json(serializeProfile(profile));
  } catch (error) {
    next(error);
  }
}

async function getPublic(req, res, next) {
  try {
    const target = req.params.id;
    if (/^[a-f0-9]{24}$/i.test(target) && await hasBlock(req.user.id, target)) {
      return res.status(404).json({ message: 'Perfil no encontrado' });
    }
    const profile = await getPublicProfile(target);
    res.status(200).json({ ...serializePublicProfile(profile), ...await getPublishedReviews(req.params.id) });
  } catch (error) {
    next(error);
  }
}

async function updateLocation(req, res, next) {
  try {
    const profile = await updateMyLocation(req.user.id, req.body);
    res.status(200).json(serializeProfile(profile));
  } catch (error) {
    next(error);
  }
}

async function deleteLocation(req, res, next) {
  try {
    await clearLocation(req.user.id);
    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
}

async function updatePreferences(req, res, next) {
  try {
    const profile = await updateMyPreferences(req.user.id, req.body);
    res.status(200).json(serializeProfile(profile));
  } catch (error) {
    next(error);
  }
}

module.exports = {
  create,
  getMe,
  updateMe,
  updatePhotos,
  getPublic,
  updateLocation,
  deleteLocation,
  updatePreferences,
};