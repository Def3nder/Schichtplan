import { createApp } from './app.js';
import { loadConfig } from './config/index.js';

const config = loadConfig();
const app = createApp(config);

const server = app.listen(config.port, () => {
  console.log(`Dienstplan läuft auf http://localhost:${config.port} (Daten: ${config.dataDir})`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
