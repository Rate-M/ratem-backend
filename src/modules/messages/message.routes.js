const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const authenticate = require('../../middlewares/auth');
const requireVerification = require('../../middlewares/require-verification');
const { getHistory, listConversations, storeMessage, serializeMessage, getMessagePhoto } = require('./message.service');
const Message = require('./message.model');
const { messagePhotoDirectory, uploadMessagePhoto, saveMessagePhoto, deleteMessagePhotos } = require('./message-photos');

const router = Router();
const photoLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => 'message-photo:' + req.user.id,
  message: { message: 'Demasiadas fotos, intenta de nuevo en un minuto' },
});

router.get('/:id/messages', authenticate, requireVerification, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getHistory(req.user.id, req.params.id, req.query.before));
  } catch (error) { next(error); }
});

router.post('/:id/messages/photo', authenticate, requireVerification, photoLimiter, uploadMessagePhoto, async (req, res, next) => {
  let filename;
  try {
    filename = await saveMessagePhoto(req.file);
    const message = await storeMessage(req.user.id, { ...req.body, matchId: req.params.id }, filename);
    // Un reintento con el mismo clientMessageId devuelve el mensaje original: la copia nueva sobra.
    if (message.photo !== filename) await deleteMessagePhotos([filename]);
    const payload = serializeMessage(message);
    req.app.get('socketServer')?.to([`user:${payload.senderId}`, `user:${payload.recipientId}`]).emit('message:new', payload);
    res.status(201).json({ message: payload });
  } catch (error) {
    if (filename) await deleteMessagePhotos([filename]).catch(() => {});
    next(error);
  }
});

router.get('/:id/messages/:messageId/photo', authenticate, requireVerification, async (req, res, next) => {
  if (req.method !== 'GET') return res.set('Allow', 'GET').sendStatus(405);
  try {
    const { filename, opened } = await getMessagePhoto(req.user.id, req.params.id, req.params.messageId);
    res.set('Cache-Control', 'private, no-store');
    res.sendFile(filename, { root: messagePhotoDirectory, cacheControl: false, acceptRanges: !opened, dotfiles: 'deny' }, async (error) => {
      if (error && opened && !res.headersSent) {
        // Si no se llegó a enviar nada (p. ej. falta el archivo), la apertura no cuenta.
        // Un corte a mitad de la descarga sí cuenta, para que no sirva como truco para reabrirla.
        await Message.updateOne({ _id: opened.id, viewedAt: { $type: 'date' } }, { $unset: { viewedAt: 1 } }).catch(() => {});
      }
      if (error) {
        if (!res.headersSent) next(Object.assign(new Error('Foto no encontrada'), { status: 404 }));
        return;
      }
      if (opened) {
        req.app.get('socketServer')?.to([`user:${opened.senderId}`, `user:${opened.recipientId}`]).emit('message:updated', opened);
      }
    });
  } catch (error) { next(error); }
});

const conversationRoutes = Router();
conversationRoutes.get('/', authenticate, requireVerification, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await listConversations(req.user.id, req.query.before));
  } catch (error) { next(error); }
});

module.exports = { messageRoutes: router, conversationRoutes };
