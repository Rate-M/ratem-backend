const { Router } = require('express');
const { body } = require('express-validator');
const rateLimit = require('express-rate-limit');
const { acceptSupportInvitation } = require('../moderation/support-invitation.service');
const authenticate = require('../../middlewares/auth');
const {
  register,
  login,
  loginPayload,
  forgotPasswordHandler,
  resetPasswordHandler,
  verifyEmailHandler,
  getVerificationStatus,
} = require('./auth.controller');

const { verifyLoginChallenge, setupAuthenticator, enableAuthenticator, disableAuthenticator } = require('./mfa.service');
const router = Router();

const authLimiter = () => rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { message: 'Demasiados intentos, intenta de nuevo en un minuto' },
  standardHeaders: true,
  legacyHeaders: false,
});

const loginLimiter = authLimiter();
const totpLimiter = authLimiter();
const settingsLimiter = authLimiter();

router.post(
  '/register',
  [
    body('email').isEmail().withMessage('Correo inválido').normalizeEmail(),

    body('password')
      .isLength({ min: 8 })
      .withMessage('La contraseña debe tener al menos 8 caracteres'),

    body('acceptPrivacy')
      .custom((value) => value === true)
      .withMessage('Debes aceptar el aviso de privacidad'),

    body('acceptTerms')
      .custom((value) => value === true)
      .withMessage('Debes aceptar los términos de servicio'),


  ],
  register
);

router.post(
  '/login',
  loginLimiter,
  [
    body('email').isEmail().withMessage('Correo inválido').normalizeEmail(),
    body('password').notEmpty().withMessage('La contraseña es obligatoria'),
  ],
  login
);

router.post('/login/totp', totpLimiter, async (req, res, next) => {
  try {
    const user = await verifyLoginChallenge(req.body?.challenge, req.body?.code);
    res.json(loginPayload(user));
  } catch (error) {
    if (error.suspension) return res.status(403).json(error.suspension);
    next(error);
  }
});

router.get('/mfa', authenticate, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ enabled: req.account.mfaEnabled === true });
});
router.post('/mfa/setup', authenticate, settingsLimiter, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await setupAuthenticator(req.account, req.body?.password));
  } catch (error) { next(error); }
});
router.post('/mfa/enable', authenticate, settingsLimiter, async (req, res, next) => {
  try {
    const { user, recoveryCodes } = await enableAuthenticator(req.user.id, req.body?.code);
    res.set('Cache-Control', 'no-store');
    req.app.get('socketServer')?.in(`user:${user._id}`).disconnectSockets(true);
    res.json({ ...loginPayload(user), recoveryCodes });
  } catch (error) { next(error); }
});
router.post('/mfa/disable', authenticate, settingsLimiter, async (req, res, next) => {
  try {
    const user = await disableAuthenticator(req.account, req.body?.password, req.body?.code);
    req.app.get('socketServer')?.in(`user:${user._id}`).disconnectSockets(true);
    res.set('Cache-Control', 'no-store');
    res.json(loginPayload(user));
  } catch (error) { next(error); }
});

router.post(
  '/forgot-password',
  loginLimiter,
  [body('email').isEmail().withMessage('Correo inválido').normalizeEmail()],
  forgotPasswordHandler
);

router.post(
  '/reset-password',
  [
    body('token').notEmpty().withMessage('Token requerido'),
    body('password')
      .isLength({ min: 8 })
      .withMessage('La contraseña debe tener al menos 8 caracteres'),
  ],
  resetPasswordHandler
);
router.post('/support-invitations/accept', loginLimiter, async (req, res, next) => {
  try {
    await acceptSupportInvitation(req.body ?? {});
    res.status(201).json({ message: 'Tu cuenta de Soporte está activa.' });
  } catch (error) { next(error); }
});

router.get('/verify-email', verifyEmailHandler);
router.get('/verification-status', authenticate, getVerificationStatus);

module.exports = router;
