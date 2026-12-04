const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  match: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  placeId: { type: String, required() { return !this.manualPlace; } },
  placeName: { type: String, maxlength: 100 },
  manualPlace: { type: String, trim: true, maxlength: 180 },
  coordinates: { type: [Number], required: true },
  startsAt: { type: Date, required: true },
  note: { type: String, maxlength: 300, default: '' },
  proposedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  revision: { type: Number, default: 0 },
  status: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending' },
  manualConfirmedBy: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  confirmedAt: { type: Date, default: null },
  confirmationMethod: { type: String, enum: ['location', 'manual', null], default: null },
  reviewsPublishedAt: { type: Date, default: null },
  reviewDeadline: { type: Date, default: null },
}, { timestamps: true });

schema.index({ match: 1, _id: -1 });
schema.index({ sender: 1 });
schema.index({ recipient: 1 });

module.exports = mongoose.model('DateInvitation', schema);
