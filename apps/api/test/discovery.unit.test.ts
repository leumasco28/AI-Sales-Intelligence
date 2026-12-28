import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchConfigSchema } from '@ai-sales/shared';
import {
  assertCampaignRunnable,
  parseCampaignConfig,
  resolveProviders,
} from '../src/modules/discovery/discovery.service.js';

test('solo las campañas READY o RUNNING pueden ejecutar discovery', () => {
  assert.doesNotThrow(() => assertCampaignRunnable({ status: 'READY' }));
  assert.doesNotThrow(() => assertCampaignRunnable({ status: 'RUNNING' }));

  for (const status of ['DRAFT', 'PAUSED', 'COMPLETED'] as const) {
    assert.throws(
      () => assertCampaignRunnable({ status }),
      (error: Error & { code?: string }) => error.name === 'AppError' && typeof error.code === 'string',
      status,
    );
  }
});

test('parseCampaignConfig valida searchConfig y limits por separado', () => {
  const ok = parseCampaignConfig({
    searchConfig: { providers: ['mock'], maxResultsPerProvider: 10 },
    limits: { maxProspects: 50 },
  });
  assert.equal(ok.searchConfig.maxResultsPerProvider, 10);
  assert.equal(ok.limits.maxProspects, 50);
  // Sin configuración se aplican los valores por defecto.
  assert.deepEqual(parseCampaignConfig({ searchConfig: null, limits: null }).searchConfig.providers, ['mock']);

  assert.throws(() => parseCampaignConfig({ searchConfig: { providers: [] }, limits: null }), /inválida/);
  assert.throws(() => parseCampaignConfig({ searchConfig: null, limits: { maxProspects: 0 } }), /inválidos/);
});

test('resolveProviders: solo proveedores habilitados y CSV con contenido', () => {
  const config = searchConfigSchema.parse({});

  assert.deepEqual(resolveProviders(undefined, config, undefined), ['mock']);
  assert.deepEqual(resolveProviders(['csv'], config, 'company_name\nAcme'), ['csv']);

  assert.throws(() => resolveProviders(['csv'], config, undefined), /contenido CSV/);
  assert.throws(
    () => resolveProviders(['http-search'], config, undefined),
    (error: Error & { code?: string }) => error.code === 'PROVIDER_NOT_CONFIGURED',
  );
});
