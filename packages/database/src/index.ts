// Cliente Prisma compartido.
// Prisma es la fuente oficial del esquema y de las migraciones:
// el SQL de referencia de la especificación no se mantiene en paralelo.

import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export * from '@prisma/client';

// Servicios de dominio de investigación (Sprint 03).
export * from './research/index.js';
