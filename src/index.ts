import { config } from './config';
import { createDb } from './db';
import { logger } from './logger';
import { closeBrowser } from './pipeline/render';
import { buildServer } from './server';

const db = createDb(config.databasePath);
const app = await buildServer({ db });

try {
  await app.listen({ port: config.port, host: config.host });
  logger.info({ port: config.port }, 'clean-pdf started');
} catch (err) {
  logger.error(err);
  process.exit(1);
}

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'shutting down');
  await app.close().catch(() => {});
  await closeBrowser();
  db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
