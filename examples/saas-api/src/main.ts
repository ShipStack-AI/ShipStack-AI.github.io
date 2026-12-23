import { loadConfig } from './config.js';
import { startServer } from './server.js';

try {
  process.loadEnvFile(); // .env, if there is one; variables already set win
} catch {}

const config = loadConfig(process.env);
const { stop } = await startServer(config);
console.log(`Listening on ${config.appUrl}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void stop().then(() => process.exit(0)));
}
