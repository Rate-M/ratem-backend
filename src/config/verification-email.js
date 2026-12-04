function verificationEmailHtml(link) {
  const safeLink = link.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Confirma tu correo en Rate&amp;Rated</title>
</head>
<body style="margin:0; padding:0; background:#fbf5f3;">
  <div style="display:none; max-height:0; max-width:0; overflow:hidden; opacity:0; mso-hide:all;">
    Confirma tu correo para continuar con la verificación de identidad en Rate&amp;Rated.
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#fbf5f3" style="width:100%;">
    <tr>
      <td align="center" style="padding:32px 12px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="width:100%; max-width:560px; background:#ffffff; border:1px solid #ebddda; border-radius:24px; overflow:hidden; font-family:Arial,Helvetica,sans-serif; color:#171416;">
          <tr>
            <td align="center" bgcolor="#f9e6e5" style="padding:34px 22px 30px; border-bottom:1px solid #efd9d7;">
              <div style="font-size:29px; line-height:34px; letter-spacing:-1.3px; font-weight:bold;">Rate<span style="color:#a71b30;">&amp;</span>Rated</div>
              <div style="padding-top:5px; font-size:11px; line-height:16px; letter-spacing:4px; color:#773e46;">DATING</div>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:38px 26px 34px;">
              <h1 style="margin:0 0 14px; font-size:34px; line-height:40px; letter-spacing:-1px; color:#171416;">Confirma tu correo</h1>
              <p style="margin:0 auto 25px; max-width:390px; font-size:16px; line-height:25px; color:#554d50;">Confirma tu dirección de correo para continuar con la verificación de tu identidad.</p>
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center" bgcolor="#a71b30" style="border-radius:999px;">
                    <a href="${safeLink}" style="display:inline-block; padding:15px 28px; border:1px solid #a71b30; border-radius:999px; color:#ffffff; background:#a71b30; font-size:16px; line-height:20px; font-weight:bold; text-decoration:none;">Confirmar mi correo</a>
                  </td>
                </tr>
              </table>
              <p style="margin:16px 0 0; color:#685b5f; font-size:13px; line-height:19px;">El enlace vence en 24 horas.</p>
            </td>
          </tr>
          <tr>
            <td align="center" bgcolor="#fdf9f8" style="padding:21px 24px; border-top:1px solid #efe4e1; color:#685b5f; font-size:13px; line-height:21px;">
              Si no creaste una cuenta en Rate&amp;Rated, puedes ignorar este correo.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

module.exports = verificationEmailHtml;
