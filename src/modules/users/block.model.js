const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  from: { type: mongoose.Schema.Types.ObjectId, required: true },
  to: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
}, { timestamps: true });
schema.index({ from: 1, to: 1 }, { unique: true });

const Block = mongoose.model('Block', schema);

async function blockedPeers(user) {
  const rows = await Block.find({ $or: [{ from: user }, { to: user }] }).select('from to').lean();
  return rows.map((row) => String(row.from) === String(user) ? row.to : row.from);
}

async function blockUser(from, to) {
  try {
    await Block.updateOne({ from, to }, { $setOnInsert: { from, to } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}

function hasBlock(first, second) {
  return Block.exists({ $or: [{ from: first, to: second }, { from: second, to: first }] });
}

module.exports = { Block, blockedPeers, blockUser, hasBlock };
