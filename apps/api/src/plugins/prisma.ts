import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@ai-sales/database';

declare module 'fastify' {
  interface FastifyInstance {
    prisma: typeof prisma;
  }
}

/** Expone el cliente Prisma compartido y lo cierra al apagar la API. */
export const prismaPlugin = fp(async (app: FastifyInstance) => {
  app.decorate('prisma', prisma);
  app.addHook('onClose', async () => {
    await prisma.$disconnect();
  });
});
