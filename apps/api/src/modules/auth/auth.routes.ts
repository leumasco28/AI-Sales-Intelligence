import type { FastifyInstance } from 'fastify';
import { loginSchema, refreshTokenSchema, registerSchema } from '@ai-sales/shared';
import { parse } from '../../lib/http.js';
import { getSessionProfile, loginUser, logout, refreshSession, registerUser } from './auth.service.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/register', async (request, reply) => {
    const input = parse(registerSchema, request.body);
    const result = await registerUser(app, input);
    return reply.code(201).send(result);
  });

  app.post('/login', async (request, reply) => {
    const input = parse(loginSchema, request.body);
    const result = await loginUser(app, input);
    return reply.send(result);
  });

  app.post('/refresh', async (request, reply) => {
    const input = parse(refreshTokenSchema, request.body);
    const tokens = await refreshSession(app, input.refreshToken);
    return reply.send(tokens);
  });

  app.post('/logout', async (request, reply) => {
    const input = parse(refreshTokenSchema, request.body);
    await logout(app, input.refreshToken);
    return reply.code(204).send();
  });

  app.get('/me', { preHandler: [app.authenticate] }, async (request, reply) => {
    const profile = await getSessionProfile(app, request.user.sub);
    return reply.send(profile);
  });
}
