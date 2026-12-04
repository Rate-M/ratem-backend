const { hasBlock, blockedPeers } = require('../users/block.model');
const mongoose = require('mongoose');
const Match = require('../matches/match.model');
const { availableAccount } = require('../users/account-status');
const User = require('../users/user.model');
const Message = require('./message.model');

function fail(message, status) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function validId(id) {
  return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
}

function serializeMessage(message) {
  return {
    id: message._id,
    matchId: message.match,
    senderId: message.sender,
    recipientId: message.recipient,
    clientMessageId: message.clientMessageId,
    text: message.text,
    createdAt: message.createdAt,
    ...(message.photo || message.viewOnce ? { photo: true } : {}),
    ...(message.viewOnce ? { viewOnce: {
      opened: Boolean(message.viewedAt),
      expired: !message.photo && !message.viewedAt,
    } } : {}),
    ...(message.reply?.messageId ? { reply: {
      messageId: message.reply.messageId,
      senderId: message.reply.senderId,
      text: message.reply.text,
    } } : {}),
  };
}

const DAY = 24 * 60 * 60 * 1000;
// Plazos de conservación de las fotos de una vez (ver message-photos.js para la purga).
const VIEW_ONCE_UNOPENED_DAYS = 14;
const VIEW_ONCE_OPENED_DAYS = 7;
const VIEW_ONCE_REPORTED_DAYS = 30;

function quotedSummary(quoted) {
  if (quoted.text) return quoted.text;
  if (quoted.viewOnce) return 'Foto de una vez';
  return quoted.photo ? 'Foto' : '';
}

async function authorizeChat(userId, matchId) {
  if (!validId(matchId)) fail('Conversación no encontrada', 404);
  const match = await Match.findOne({
    _id: matchId, status: 'active', $or: [{ userA: userId }, { userB: userId }],
  });
  if (!match) fail('Conversación no encontrada', 404);

  const available = await User.countDocuments({
    _id: { $in: [match.userA, match.userB] },
    verificationStatus: 'approved', deletionRequestedAt: null, ...availableAccount(),
  });
  if (available !== 2 || await hasBlock(match.userA, match.userB)) fail('Conversación no disponible', 403);
  return match;
}

// Guarda el mensaje y devuelve el documento; con photo, el texto es un pie opcional.
async function storeMessage(userId, data, photo) {
  const viewOnce = photo && (data?.viewOnce === true || data?.viewOnce === 'true');
  const textValid = typeof data?.text === 'string' && data.text.length <= 2000 && (photo || data.text.trim());
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    Object.keys(data).some((key) => !['matchId', 'clientMessageId', 'text', 'replyTo', ...(photo ? ['viewOnce'] : [])].includes(key)) ||
    (photo && data.viewOnce !== undefined && !['true', 'false', true, false].includes(data.viewOnce)) ||
    typeof data.clientMessageId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(data.clientMessageId) ||
    (data.replyTo !== undefined && !validId(data.replyTo)) ||
    !(textValid || (photo && data.text === undefined))) {
    fail(photo
      ? 'Envía clientMessageId y, si quieres, un texto de hasta 2000 caracteres con la foto'
      : 'Envía matchId, clientMessageId y un texto de entre 1 y 2000 caracteres', 400);
  }
  const match = await authorizeChat(userId, data.matchId);
  const recipient = String(match.userA) === userId ? match.userB : match.userA;
  const fields = {
    match: match._id, sender: userId, recipient,
    clientMessageId: data.clientMessageId, text: (data.text ?? '').trim(),
    ...(photo ? { photo } : {}),
    ...(viewOnce ? { viewOnce: true, photoPurgeAt: new Date(Date.now() + VIEW_ONCE_UNOPENED_DAYS * DAY) } : {}),
  };
  if (data.replyTo) {
    const quoted = await Message.findOne({ _id: data.replyTo, match: match._id }).select('sender text photo viewOnce').lean();
    if (!quoted) fail('El mensaje que quieres responder no existe en esta conversación', 404);
    fields.reply = { messageId: quoted._id, senderId: quoted.sender, text: quotedSummary(quoted).slice(0, 240) };
  }
  let message;
  try {
    message = await Message.create(fields);
  } catch (error) {
    if (error.code !== 11000) throw error;
    message = await Message.findOne({
      match: match._id, sender: userId, clientMessageId: data.clientMessageId,
    });
    if (!message) throw error;
    if (message.text !== fields.text || Boolean(message.photo) !== Boolean(photo) ||
      Boolean(message.viewOnce) !== Boolean(viewOnce) ||
      String(message.reply?.messageId ?? '') !== String(fields.reply?.messageId ?? '')) fail('El identificador ya corresponde a otro mensaje', 409);
  }
  return message;
}

async function sendMessage(userId, data) {
  return serializeMessage(await storeMessage(userId, data));
}

// Devuelve el archivo a servir. Una foto de una vez se marca como abierta antes de entregarla,
// de forma atómica, para que dos peticiones simultáneas no la muestren dos veces.
async function getMessagePhoto(userId, matchId, messageId) {
  if (!validId(messageId)) fail('Foto no encontrada', 404);
  const match = await authorizeChat(userId, matchId);
  const message = await Message.findOne({ _id: messageId, match: match._id })
    .select('photo viewOnce viewedAt recipient').lean();
  if (!message || (!message.photo && !message.viewOnce)) fail('Foto no encontrada', 404);
  if (!message.viewOnce) return { filename: message.photo };
  if (String(message.recipient) !== String(userId)) fail('Solo quien recibe una foto de una vez puede abrirla', 403);
  if (message.viewedAt) fail('Ya abriste esta foto', 410);
  if (!message.photo) fail('Esta foto caducó sin abrirse', 410);
  const now = new Date();
  const opened = await Message.findOneAndUpdate(
    { _id: message._id, recipient: userId, viewOnce: true, viewedAt: null, photo: { $exists: true } },
    { $set: { viewedAt: now, photoPurgeAt: new Date(now.getTime() + VIEW_ONCE_OPENED_DAYS * DAY) } },
    { returnDocument: 'after' },
  ).lean();
  if (!opened) fail('Ya abriste esta foto', 410);
  return { filename: opened.photo, opened: serializeMessage(opened) };
}

// Al reportar una foto de una vez se conserva más tiempo para que Soporte pueda revisarla.
async function retainReportedPhoto(messageId) {
  await Message.updateOne(
    { _id: messageId, viewOnce: true, photo: { $exists: true } },
    { $max: { photoPurgeAt: new Date(Date.now() + VIEW_ONCE_REPORTED_DAYS * DAY) } },
  );
}

async function getHistory(userId, matchId, before) {
  if (before !== undefined && !validId(before)) fail('Cursor inválido', 400);
  const match = await authorizeChat(userId, matchId);
  const own = String(match.userA) === userId ? 'userA' : 'userB';
  const other = own === 'userA' ? 'userB' : 'userA';
  const filter = { match: matchId };
  if (before) filter._id = { $lt: before };
  const rows = await Message.find(filter).sort({ _id: -1 }).limit(51).lean();
  return {
    messages: rows.slice(0, 50).map(serializeMessage),
    readThrough: {
      me: match.chatReadThrough?.[own] ?? null,
      other: match.chatReadThrough?.[other] ?? null,
    },
    nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
  };
}

async function markChatRead(userId, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    Object.keys(data).some((key) => !['matchId', 'messageId'].includes(key)) || !validId(data.messageId)) {
    fail('Envía el identificador del mensaje leído', 400);
  }

  const match = await authorizeChat(userId, data.matchId);
  const own = String(match.userA) === userId ? 'userA' : 'userB';
  const other = own === 'userA' ? 'userB' : 'userA';
  const message = await Message.findOne({
    _id: data.messageId, match: match._id, recipient: userId, sender: match[other],
  }).select('_id').lean();
  if (!message) fail('Mensaje no encontrado', 404);

  const previous = await Match.findOneAndUpdate(
    { _id: match._id, status: 'active', [own]: userId },
    { $max: { ['chatReadThrough.' + own]: message._id } },
    { returnDocument: 'before', timestamps: false }
  ).lean();
  if (!previous) fail('Conversación no encontrada', 404);

  const previousId = previous.chatReadThrough?.[own];
  const advanced = !previousId || String(previousId) < String(message._id);
  return {
    advanced,
    otherUserId: match[other],
    receipt: { matchId: match._id, readerId: userId, messageId: advanced ? message._id : previousId },
  };
}

async function listConversations(userId, before) {
  const pageSize = 50;
  let cursorFilter = [];
  if (before !== undefined) {
    if (typeof before !== 'string') fail('Cursor inválido', 400);
    const [timestamp, id, extra] = before.split('_');
    const date = new Date(timestamp);
    if (!validId(id) || extra !== undefined || !Number.isFinite(date.getTime()) ||
      date.toISOString() !== timestamp) fail('Cursor inválido', 400);

    cursorFilter = [{ $match: { $or: [
      { 'lastMessage.createdAt': { $lt: date } },
      { 'lastMessage.createdAt': date, 'lastMessage._id': { $lt: new mongoose.Types.ObjectId(id) } },
    ] } }];
  }

  const member = new mongoose.Types.ObjectId(userId);
  const blocked = await blockedPeers(userId);
  const rows = await Match.aggregate([
    { $match: { status: 'active', userA: { $nin: blocked }, userB: { $nin: blocked }, $or: [{ userA: member }, { userB: member }] } },
    { $lookup: {
      from: User.collection.name,
      localField: 'userA',
      foreignField: '_id',
      pipeline: [{ $match: { verificationStatus: 'approved', deletionRequestedAt: null, ...availableAccount() } }, { $project: { _id: 1 } }],
      as: 'accountA',
    } },
    { $lookup: {
      from: User.collection.name,
      localField: 'userB',
      foreignField: '_id',
      pipeline: [{ $match: { verificationStatus: 'approved', deletionRequestedAt: null, ...availableAccount() } }, { $project: { _id: 1 } }],
      as: 'accountB',
    } },
    { $match: { 'accountA.0': { $exists: true }, 'accountB.0': { $exists: true } } },
    { $lookup: {
      from: Message.collection.name,
      localField: '_id',
      foreignField: 'match',
      pipeline: [{ $sort: { createdAt: -1, _id: -1 } }, { $limit: 1 }],
      as: 'lastMessage',
    } },
    { $unwind: '$lastMessage' },
    ...cursorFilter,
    { $sort: { 'lastMessage.createdAt': -1, 'lastMessage._id': -1 } },
    { $limit: pageSize + 1 },
  ]);

  const conversations = rows.slice(0, pageSize).map((match) => ({
    id: match._id,
    otherUserId: match.userA.equals(member) ? match.userB : match.userA,
    lastMessage: serializeMessage(match.lastMessage),
    streakDays: match.streak?.current ?? 0,
  }));
  const last = conversations.at(-1)?.lastMessage;
  return {
    conversations,
    nextCursor: rows.length > pageSize ? `${last.createdAt.toISOString()}_${last.id}` : null,
  };
}

module.exports = { sendMessage, storeMessage, serializeMessage, getMessagePhoto, retainReportedPhoto, getHistory, listConversations, markChatRead };
