const mongoose = require('mongoose');
const Match = require('../src/modules/matches/match.model');
const Swipe = require('../src/modules/swipes/swipe.model');
const { ensureMutualMatch } = require('../src/modules/matches/match.service');

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('Configura MONGODB_URI antes de ejecutar la migración');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const apply = process.argv.includes('--apply');
  const indexes = await Match.collection.indexes();
  const current = indexes.find(({ key, unique }) =>
    unique && Object.keys(key).join(',') === 'userA,userB' && key.userA === 1 && key.userB === 1
  );
  const obsolete = indexes.find(({ name }) => name === 'pairKey_1');
  if (!current || (obsolete && (!obsolete.unique || Object.keys(obsolete.key).join(',') !== 'pairKey' ||
      obsolete.key.pairKey !== 1 || Match.schema.path('pairKey')))) {
    throw new Error('La configuración de índices difiere de la esperada');
  }
  if (obsolete && await Match.collection.countDocuments({ $or: [
    { userA: { $exists: false } }, { userB: { $exists: false } },
  ] })) {
    throw new Error('Existen matches con un formato anterior');
  }

  console.log(JSON.stringify({ apply, currentIndex: current.name, obsoleteIndex: obsolete?.name ?? null }));
  if (apply && obsolete) await Match.collection.dropIndex(obsolete.name);

  let pending = 0;
  let recovered = 0;
  const likes = Swipe.find({ action: 'like' }).select('from to').lean().cursor();
  for await (const { from, to } of likes) {
    if (String(from) >= String(to) ||
        !await Swipe.exists({ from: to, to: from, action: 'like' }) ||
        await Match.exists({ userA: from, userB: to })) continue;

    pending++;
    if (apply && await ensureMutualMatch(from, to)) recovered++;
  }
  console.log(JSON.stringify({ mutualLikesWithoutMatch: pending, recovered }));
}

main().catch((error) => {
  console.error(error.code ?? error.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
