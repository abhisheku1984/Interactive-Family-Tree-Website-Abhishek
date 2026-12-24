import { config, validateConfig, warnings } from './config.js';
import { logger } from './lib/logger.js';
import { createRepository } from './data/repository.js';
import { createApp } from './app.js';

const problems = validateConfig(config);
if (problems.length) {
  logger.warn('Configuration needs attention', { problems });
  if (config.isProduction) {
    logger.error('Refusing to start in production with an invalid configuration.');
    for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
    process.exit(1);
  }
}
for (const warning of warnings) logger.warn(warning);

const repo = createRepository({ cfg: config });
const app = createApp({ repo });

const server = app.listen(config.port, config.host, async () => {
  logger.info('Family tree server listening', {
    url: `http://${config.host}:${config.port}`,
    mode: config.sheets.mode,
    env: config.env,
  });

  // Warm the cache so the first visitor does not wait on Google.
  try {
    const snapshot = await repo.getSnapshot({ force: true });
    logger.info('Initial sync complete', {
      people: snapshot.graph.size,
      generations: snapshot.graph.maxGeneration + 1,
      errors: snapshot.issueSummary.error,
      warnings: snapshot.issueSummary.warning,
    });
  } catch (error) {
    logger.error('Initial sync failed — the API will retry on first request', { error: error.message });
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    logger.error(`Port ${config.port} is already in use. Set PORT to a free port.`);
    process.exit(1);
  }
  logger.error('Server error', { error: error.message });
  process.exit(1);
});

function shutdown(signal) {
  logger.info(`Received ${signal}; shutting down.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
