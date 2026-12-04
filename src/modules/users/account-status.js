function isSuspended(account, now = new Date()) {
  return Boolean(account?.suspendedPermanently || account?.suspendedUntil > now);
}

function availableAccount(now = new Date()) {
  return {
    suspendedPermanently: { $ne: true },
    $or: [{ suspendedUntil: null }, { suspendedUntil: { $lte: now } }],
  };
}

function suspensionDetails(account) {
  const permanent = Boolean(account.suspendedPermanently);
  const suspendedUntil = permanent ? null : account.suspendedUntil;
  const end = suspendedUntil?.toLocaleString('es-MX', {
    timeZone: 'America/Monterrey', dateStyle: 'long', timeStyle: 'short',
  });
  return {
    code: 'ACCOUNT_SUSPENDED',
    message: permanent ? 'Tu cuenta está suspendida permanentemente.' :
      `Tu cuenta está suspendida hasta el ${end} (hora de Monterrey).`,
    suspendedUntil,
    permanent,
  };
}

module.exports = { isSuspended, availableAccount, suspensionDetails };
