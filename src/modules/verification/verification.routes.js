const { Router } = require('express');
const authenticate = require('../../middlewares/auth');
const { uploadEvidence } = require('./evidence');
const { start, current } = require('./verification.controller');

const router = Router();

router.get('/sessions/current', authenticate, current);

router.post('/sessions', authenticate, (req, res, next) => {
  uploadEvidence(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ message: 'Cada foto puede pesar hasta 2 MB.' });
    }
    return next(error);
  });
}, start);

module.exports = router;
