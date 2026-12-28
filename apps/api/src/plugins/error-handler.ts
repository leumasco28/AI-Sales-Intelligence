import fp from 'fastify-plugin';
import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { Prisma } from '@ai-sales/database';
import { AppError } from '../lib/errors.js';

/** Traduce errores de dominio, validación y Prisma a respuestas JSON uniformes. */
export const errorHandlerPlugin = fp(async (app: FastifyInstance) => {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
    }

    if (error instanceof ZodError) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos inválidos',
          details: error.flatten(),
        },
      });
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      switch (error.code) {
        case 'P2002':
          return reply.code(409).send({
            error: { code: 'CONFLICT', message: 'El recurso ya existe (violación de unicidad)' },
          });
        case 'P2003':
          return reply.code(400).send({
            error: { code: 'INVALID_REFERENCE', message: 'Referencia a un recurso inexistente' },
          });
        case 'P2025':
          return reply.code(404).send({
            error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
          });
        default:
          request.log.error({ err: error }, 'Error de Prisma no controlado');
          return reply.code(500).send({
            error: { code: 'DATABASE_ERROR', message: 'Error al acceder a la base de datos' },
          });
      }
    }

    if (error.validation) {
      return reply.code(400).send({
        error: { code: 'BAD_REQUEST', message: error.message, details: error.validation },
      });
    }

    request.log.error({ err: error }, 'Error no controlado');
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
    });
  });

  app.setNotFoundHandler((request, reply) => {
    return reply.code(404).send({
      error: {
        code: 'NOT_FOUND',
        message: `Ruta no encontrada: ${request.method} ${request.url}`,
      },
    });
  });
});
