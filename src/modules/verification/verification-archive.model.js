const mongoose = require('mongoose');

// Keep the decision in VerificationSession after the photos expire.
const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  expiresAt: { type: Date, required: true },
  evidence: {
    type: new mongoose.Schema({ front: Buffer, back: Buffer, selfie: Buffer }, { _id: false }),
    select: false,
  },
});

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('VerificationArchive', schema);
