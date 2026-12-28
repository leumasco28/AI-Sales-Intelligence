import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import {
  assertProductsInOrganization,
  assertProfileInOrganization,
  campaignSummary,
} from '../src/modules/campaigns/campaigns.service.js';

/** Doble mínimo de la instancia de Fastify: el servicio solo usa `app.prisma`. */
function fakeApp(prisma: Record<string, unknown>): FastifyInstance {
  return { prisma } as unknown as FastifyInstance;
}

test('campaignSummary separa los conteos del objeto de campaña', () => {
  const summary = campaignSummary({
    id: 'c1',
    name: 'Campaña',
    _count: { prospects: 3, discoveryRuns: 2 },
  });
  assert.deepEqual(summary, { id: 'c1', name: 'Campaña', prospectCount: 3, discoveryRunCount: 2 });
});

test('campaignSummary tolera campañas sin conteos', () => {
  assert.deepEqual(campaignSummary({ id: 'c1' }), { id: 'c1', prospectCount: 0, discoveryRunCount: 0 });
});

test('assertProductsInOrganization no consulta si no hay productos', async () => {
  let called = false;
  const app = fakeApp({
    product: {
      findMany: async () => {
        called = true;
        return [];
      },
    },
  });
  await assertProductsInOrganization(app, 'org-1', []);
  assert.equal(called, false);
});

test('assertProductsInOrganization acepta productos de la organización', async () => {
  const app = fakeApp({ product: { findMany: async () => [{ id: 'p1' }, { id: 'p2' }] } });
  await assert.doesNotReject(() => assertProductsInOrganization(app, 'org-1', ['p1', 'p2', 'p1']));
});

test('assertProductsInOrganization rechaza productos ajenos o inexistentes', async () => {
  const app = fakeApp({ product: { findMany: async () => [{ id: 'p1' }] } });
  await assert.rejects(
    () => assertProductsInOrganization(app, 'org-1', ['p1', 'p-ajeno']),
    (error: Error) => error.message.includes('p-ajeno') && error.name === 'AppError',
  );
});

test('assertProfileInOrganization verifica pertenencia a la organización', async () => {
  const own = fakeApp({ businessProfile: { findFirst: async () => ({ id: 'bp1' }) } });
  await assert.doesNotReject(() => assertProfileInOrganization(own, 'org-1', 'bp1'));

  const foreign = fakeApp({ businessProfile: { findFirst: async () => null } });
  await assert.rejects(
    () => assertProfileInOrganization(foreign, 'org-1', 'bp-ajeno'),
    (error: Error) => error.name === 'AppError' && error.message.includes('no encontrado'),
  );
});
