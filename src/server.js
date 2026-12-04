require('dotenv').config();
const app = require('./app');
const connectDB = require('./config/db');
const { createServer } = require('http');
const { attachSocketServer } = require('./realtime/socket');
const { startStreakScheduler } = require('./modules/streaks/streak.scheduler');
const { startMessagePhotoPurge } = require('./modules/messages/message-photos');
require('./modules/consents/consent.service');

const { getStreakThresholdDays } = require('./config/streak');
const { getDateCheckinSettings } = require('./config/date-checkin');

const PORT = process.env.PORT || 3000;

try {
  getStreakThresholdDays();
  getDateCheckinSettings();
} catch (err) {
  console.error('Configuración inválida:', err.message);
  process.exit(1);
}

connectDB()
  .then(() => {
    const server = createServer(app);
    app.set('socketServer', attachSocketServer(server));
    startStreakScheduler();
    startMessagePhotoPurge();
    server.listen(PORT, () => console.log(`API en http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error('Error al conectar a MongoDB:', err.message);
    process.exit(1);
  });
