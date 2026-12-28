import { createDiscoveryQueue } from '@ai-sales/workflows';
import { buildApp } from './app.js';
import { env } from './config/env.js';

// La cola solo se crea si hay Redis configurado; sin ella la API sigue funcionando
// y las operaciones de discovery responden 503 de forma explícita.
const discoveryQueue = env.REDIS_URL ? createDiscoveryQueue(env.REDIS_URL) : null;
const app = await buildApp({ discoveryQueue });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Apagando la API');
  try {
    if (discoveryQueue) await discoveryQueue.close();
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, 'Error durante el apagado');
    process.exit(1);
  }
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: env.API_PORT, host: env.API_HOST });
} catch (error) {
  app.log.error({ err: error }, 'No fue posible iniciar la API');
  process.exit(1);
}
