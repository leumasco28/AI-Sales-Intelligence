import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { env } from './config/env.js';
import { prismaPlugin } from './plugins/prisma.js';
import { authPlugin } from './plugins/auth.js';
import { errorHandlerPlugin } from './plugins/error-handler.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { organizationRoutes } from './modules/organizations/organizations.routes.js';
import { profileRoutes } from './modules/profiles/profiles.routes.js';
import { productRoutes } from './modules/products/products.routes.js';
import { campaignRoutes } from './modules/campaigns/campaigns.routes.js';
import { prospectRoutes } from './modules/prospects/prospects.routes.js';
import { approvalRoutes } from './modules/approvals/approvals.routes.js';
import { activityRoutes } from './modules/activities/activities.routes.js';
import { discoveryRoutes } from './modules/discovery/discovery.routes.js';
import { researchRoutes } from './modules/research/research.routes.js';
import { assessmentsRoutes } from './modules/research/assessments.routes.js';
import type { DiscoveryQueue } from './modules/discovery/discovery.service.js';
import type { ResearchJobData } from '@ai-sales/workflows';
import type { Queue } from 'bullmq';

export interface BuildAppOptions {
  logger?: boolean;
  /** Cola de Discovery; null (por defecto) hace que crear ejecuciones responda 503. */
  discoveryQueue?: DiscoveryQueue;
  /** Cola de Research; sin ella las ejecuciones se registran como pendientes (Fase 5). */
  researchQueue?: Queue<ResearchJobData> | null;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      options.logger ?? env.NODE_ENV === 'development'
        ? { level: env.NODE_ENV === 'test' ? 'silent' : 'info' }
        : false,
    // Límites defensivos: ningún cuerpo (notas, CSV) debería superarlos.
    bodyLimit: 2 * 1024 * 1024,
    maxParamLength: 500,
    // En producción no se responde con la traza de los errores.
    disableRequestLogging: false,
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    credentials: true,
  });

  await app.register(prismaPlugin);
  await app.register(authPlugin);
  await app.register(errorHandlerPlugin);

  // Salud del proceso (sin tocar la base de datos).
  app.get('/health', async () => ({
    status: 'ok',
    service: 'ai-sales-intelligence-api',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  }));

  // Preparación: verifica las dependencias reales (PostgreSQL y, si está configurado, Redis).
  // No expone detalles internos ni cadenas de conexión.
  app.get('/ready', async (_request, reply) => {
    const checks: Record<string, 'up' | 'down' | 'not_configured'> = {};

    try {
      await app.prisma.$queryRaw`SELECT 1`;
      checks.database = 'up';
    } catch {
      checks.database = 'down';
    }

    const redisUrl = env.REDIS_URL;
    if (!redisUrl) {
      checks.redis = 'not_configured';
    } else {
      const { Redis } = await import('ioredis');
      const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 1500, lazyConnect: true });
      try {
        await redis.connect();
        checks.redis = (await redis.ping()) === 'PONG' ? 'up' : 'down';
      } catch {
        checks.redis = 'down';
      } finally {
        redis.disconnect();
      }
    }

    // Redis es opcional: solo hace falta para encolar trabajos.
    const ready = checks.database === 'up';
    return reply.code(ready ? 200 : 503).send({ status: ready ? 'ready' : 'not_ready', checks });
  });

  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(organizationRoutes, { prefix: '/api/v1/organizations' });
  await app.register(profileRoutes, { prefix: '/api/v1/organizations' });
  await app.register(productRoutes, { prefix: '/api/v1/organizations' });
  await app.register(campaignRoutes, { prefix: '/api/v1/organizations' });
  await app.register(discoveryRoutes, {
    prefix: '/api/v1/organizations',
    queue: options.discoveryQueue ?? null,
  });
  await app.register(researchRoutes, {
    prefix: '/api/v1/organizations',
    queue: options.researchQueue ?? null,
  });
  await app.register(assessmentsRoutes, { prefix: '/api/v1/organizations' });
  await app.register(prospectRoutes, { prefix: '/api/v1/organizations' });
  await app.register(approvalRoutes, { prefix: '/api/v1/organizations' });
  await app.register(activityRoutes, { prefix: '/api/v1/organizations' });

  return app;
}
