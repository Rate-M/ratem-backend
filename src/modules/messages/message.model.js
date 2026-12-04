const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  match: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  clientMessageId: { type: String, required: true, maxlength: 64 },
  text: { type: String, default: '', maxlength: 2000 },
  // Nombre del archivo en uploads/messages; solo se entrega a los participantes del chat.
  photo: { type: String, match: /^[a-f0-9-]{36}\.(?:jpg|png)$/ },
  // Foto de una vez: solo quien la recibe la abre, una vez; después el archivo se purga.
  viewOnce: { type: Boolean, default: undefined },
  viewedAt: Date,
  photoPurgeAt: Date,
  reply: {
    messageId: mongoose.Schema.Types.ObjectId,
    senderId: mongoose.Schema.Types.ObjectId,
    text: String,
  },
}, { timestamps: { createdAt: true, updatedAt: false } });

messageSchema.index({ match: 1, sender: 1, clientMessageId: 1 }, { unique: true });
messageSchema.index({ match: 1, _id: -1 });
messageSchema.index({ match: 1, createdAt: -1, _id: -1 });
messageSchema.index({ photoPurgeAt: 1 }, { partialFilterExpression: { photoPurgeAt: { $type: 'date' } } });
messageSchema.index({ sender: 1 });
messageSchema.index({ recipient: 1 });

module.exports = mongoose.model('Message', messageSchema);
