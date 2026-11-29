const nodemailer = require('nodemailer');

let transportPromise;

async function createTransporter() {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM, CLIENT_URL } = process.env;
    if (process.env.NODE_ENV === 'production' || SMTP_HOST || SMTP_PORT || SMTP_USER || SMTP_PASS || MAIL_FROM) {
        const port = Number(SMTP_PORT);
        if (!SMTP_HOST || !Number.isInteger(port) || port < 1 || port > 65535 ||
            !SMTP_USER || !SMTP_PASS || !MAIL_FROM) {
            throw new Error('Configura SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS y MAIL_FROM.');
        }
        if (process.env.NODE_ENV === 'production' && !CLIENT_URL?.startsWith('https://')) {
            throw new Error('Configura CLIENT_URL con el dominio HTTPS de la app.');
        }

        return nodemailer.createTransport({
            host: SMTP_HOST,
            port,
            secure: port === 465,
            requireTLS: port !== 465,
            auth: { user: SMTP_USER, pass: SMTP_PASS },
        });
    }

    const testAccount = await nodemailer.createTestAccount();
    return nodemailer.createTransport({
        host: testAccount.smtp.host,
        port: testAccount.smtp.port,
        secure: testAccount.smtp.secure,
        auth: { user: testAccount.user, pass: testAccount.pass },
    });
}

function getTransporter() {
    transportPromise ??= createTransporter().catch((error) => {
        transportPromise = undefined;
        throw error;
    });
    return transportPromise;
}

function sender() {
    return { name: 'Rate&Rated', address: process.env.MAIL_FROM || 'no-reply@ratem.com' };
}

async function sendVerificationEmail(email, token ) {
    const mailer = await getTransporter();

    const link = process.env.CLIENT_URL
        ? new URL(`/confirmar-correo/${encodeURIComponent(token)}`, process.env.CLIENT_URL).href
        : `http://localhost:${process.env.PORT || 3000}/api/auth/verify-email?token=${encodeURIComponent(token)}`;

    const info = await mailer.sendMail({
        from: sender(),
        to: email,
        subject: 'Confirma tu correo en Rate&Rated',
        text: `Por favor, haz clic en el siguiente enlace para verificar tu correo electrónico: ${link}`,
        html: `
        <h1>Bienvenido a Rate&amp;Rated</h1>
        <p>Confirma tu correo haciendo clic en el enlace:</p>
        <a href="${link}">Confirmar mi correo</a>
        <p>El enlace vence en 24 horas.</p>
        `,
    });

    const preview = !process.env.SMTP_HOST && nodemailer.getTestMessageUrl(info);
    if (preview) console.log('abre tu correo de prueba', preview);
}

async function sendPasswordResetEmail(email, token) {
    const base = process.env.CLIENT_URL || 'http://localhost:5173';
    const link = new URL('/cambiar-contrasena/' + encodeURIComponent(token), base).href;
    const mailer = await getTransporter();
    const info = await mailer.sendMail({
        from: sender(),
        to: email,
        subject: 'Restablece tu contraseña en Rate&Rated',
        text: 'Restablece tu contraseña con este enlace, válido por una hora: ' + link +
            '\nSi no solicitaste el cambio, puedes ignorar este correo.',
    });
    const preview = !process.env.SMTP_HOST && nodemailer.getTestMessageUrl(info);
    if (preview) console.log('Correo de recuperación de prueba:', preview);
}

module.exports = { getTransporter, sendVerificationEmail, sendPasswordResetEmail };
