import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canAssignVerifiedFact,
  describeDomainError,
  effectiveMaxSources,
  isCancellable,
  resolveCampaignLimits,
  resolveResearchConfig,
} from '../src/modules/research/research.validation.js';
import { researchConfigSchema } from '@ai-sales/shared';

test('resolveResearchConfig aplica la precedencia run > campaña > defaults', () => {
  const defaults = researchConfigSchema.parse({});
  assert.deepEqual(resolveResearchConfig(undefined, null), defaults);

  const campaign = { providers: ['csv'], maxSources: 20 };
  const fromCampaign = resolveResearchConfig(null, campaign);
  assert.deepEqual(fromCampaign.providers, ['csv']);
  assert.equal(fromCampaign.maxSources, 20);

  const merged = resolveResearchConfig({ maxSources: 5 }, campaign);
  assert.equal(merged.maxSources, 5, 'el run tiene prioridad');
  assert.deepEqual(merged.providers, ['csv'], 'lo no especificado se hereda de la campaña');

  // Configuración inválida (campaña o run) no rompe: se usa la válida o los defaults.
  assert.deepEqual(resolveResearchConfig({ maxSources: 999 }, campaign).providers, ['csv']);
  assert.deepEqual(resolveResearchConfig(null, { providers: [] }), defaults);
});

test('resolveCampaignLimits usa defaults ante datos inválidos', () => {
  assert.equal(resolveCampaignLimits(null).maxProspects, 1000);
  assert.equal(resolveCampaignLimits({ maxProspects: 7 }).maxProspects, 7);
  assert.equal(resolveCampaignLimits({ maxProspects: 0 }).maxProspects, 1000);
});

test('effectiveMaxSources nunca baja de 1 y respeta el límite de campaña', () => {
  const config = researchConfigSchema.parse({ maxSources: 10 });
  assert.equal(effectiveMaxSources(config, 5), 5);
  assert.equal(effectiveMaxSources(config, 50), 10);
  assert.equal(effectiveMaxSources(config, 0), 1);
});

test('isCancellable solo para ejecuciones no terminales', () => {
  for (const status of ['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED']) {
    assert.equal(isCancellable(status), false, status);
  }
  for (const status of ['PENDING', 'RUNNING']) assert.equal(isCancellable(status), true, status);
});

test('canAssignVerifiedFact exige rol y verificación documentada', () => {
  assert.equal(canAssignVerifiedFact('VIEWER', { kind: 'SOURCE_REPORTED' }, undefined), true);
  assert.equal(canAssignVerifiedFact('RESEARCHER', { kind: 'VERIFIED_FACT' }, 'Llamé a la cámara'), false);
  assert.equal(canAssignVerifiedFact('MANAGER', { kind: 'VERIFIED_FACT' }, undefined), false);
  assert.equal(canAssignVerifiedFact('MANAGER', { kind: 'VERIFIED_FACT' }, 'corto'), false);
  assert.equal(
    canAssignVerifiedFact('MANAGER', { kind: 'VERIFIED_FACT' }, 'Verificado en la cámara de comercio con el NIT'),
    true,
  );
  assert.equal(
    canAssignVerifiedFact('SUPERADMIN', { kind: 'VERIFIED_FACT' }, 'Verificado en el registro público oficial'),
    true,
  );
});

test('describeDomainError mapea códigos de dominio a HTTP', () => {
  assert.deepEqual(describeDomainError(new Error('NOT_FOUND: ejecución no encontrada')), {
    status: 404, code: 'NOT_FOUND', message: 'ejecución no encontrada',
  });
  assert.equal(describeDomainError(new Error('EVIDENCE_REQUIRED: falta evidencia'))?.status, 409);
  assert.equal(describeDomainError(new Error('VERIFICATION_REQUIRED: falta'))?.status, 409);
  assert.equal(describeDomainError(new Error('FORBIDDEN: sin rol'))?.status, 403);
  assert.equal(describeDomainError(new Error('VALIDATION: datos'))?.status, 422);
  assert.equal(describeDomainError(new Error('RUN_NOT_TERMINABLE: terminó'))?.status, 409);
  // Errores desconocidos no se disfrazan: suben al handler general (500).
  assert.equal(describeDomainError(new Error('boom')), null);
  assert.equal(describeDomainError('texto'), null);
});
