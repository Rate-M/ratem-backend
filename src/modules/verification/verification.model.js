const mongoose = require('mongoose');
const Decision = require('../moderation/decision.schema');

const verificationSessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    provider: {
      type: String,
      required: true,
    },
    providerSessionId: {
      type: String,
      required: true,
    },
    verificationUrl: {
      type: String,
      default: null,
    },
    documentType: { type: String, enum: ['ine', 'passport', 'driver_license'] },
    evidence: {
      type: new mongoose.Schema({ front: Buffer, back: Buffer, selfie: Buffer }, { _id: false }),
      select: false,
    },
    evidenceExpiresAt: Date,
    retainAfterReview: Boolean,
    supportReview: { type: Decision, default: null },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'expired'],
      default: 'pending',
    },
    providerStatus: {
      type: String,
      default: null,
    },
    decidedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

verificationSessionSchema.index(
  { provider: 1, providerSessionId: 1 },
  { unique: true }
);

verificationSessionSchema.index({ evidenceExpiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model(
  'VerificationSession',
  verificationSessionSchema
);
