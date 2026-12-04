const Verification = require('./verification.model');
const { parseEvidence } = require('./evidence');
const {
  serializeSession,
  startVerification,
} = require('./verification.service');

async function start(req, res, next) {
  try {
    const type = req.body?.documentType;
    const evidence = parseEvidence(type, req.files);
    const retainAfterReview = req.body?.evidenceRetention === '7d-from-submission';
    const { session, created } = await startVerification(req.user.id, type, evidence, retainAfterReview);
    res.status(created ? 201 : 200).json(serializeSession(session));
  } catch (error) {
    next(error);
  }
}

async function current(req, res, next) {
  try {
    const accountStatus = req.account.verificationStatus;
    const pending = accountStatus === 'pending' && await Verification.exists({
      user: req.user.id, provider: 'support', status: 'pending', evidenceExpiresAt: { $gt: new Date() },
    });
    res.set('Cache-Control', 'no-store');
    res.json({ status: pending ? 'pending' : ['approved', 'rejected'].includes(accountStatus) ? accountStatus : 'idle' });
  } catch (error) {
    next(error);
  }
}

module.exports = { start, current };
