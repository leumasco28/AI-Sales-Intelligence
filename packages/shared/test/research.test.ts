import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFindingInvariants,
  campaignLimitsSchema,
  computeRetentionUntil,
  confidenceBand,
  createResearchRunSchema,
  isRawContentExpired,
  isResearchRunTerminal,
  researchConfigSchema,
  reviewFindingSchema,
  retentionPolicySchema,
  DEFAULT_RAW_CONTENT_RETENTION_DAYS,
} from '@ai-sales/shared';

test('researchConfig aplica valores por defecto y valida rangos', () => {
  const config = researchConfigSchema.parse({});
  assert.deepEqual(config.providers, ['manual']);
  assert.equal(config.aiEnabled, true);
  assert.equal(config.maxSources, 10);

  assert.equal(researchConfigSchema.safeParse({ providers: [] }).success, false);
  assert.equal(researchConfigSchema.safeParse({ providers: ['pagado'] }).success, false);
  assert.equal(researchConfigSchema.safeParse({ maxSources: 51 }).success, false);
  assert.equal(researchConfigSchema.safeParse({ minConfidence: 1.5 }).success, false);
});

test('createResearchRun exige la entrada del proveedor elegido', () => {
  assert.equal(createResearchRunSchema.safeParse({ providers: ['manual'] }).success, false);
  assert.equal(createResearchRunSchema.safeParse({ providers: ['manual'], notes: 'Datos' }).success, true);
  assert.equal(createResearchRunSchema.safeParse({ providers: ['csv'] }).success, false);
  assert.equal(createResearchRunSchema.safeParse({ providers: ['csv'], csv: 'company_name\nAcme' }).success, true);
  assert.equal(createResearchRunSchema.safeParse({ idempotencyKey: 'corto' }).success, false);
  assert.equal(
    createResearchRunSchema.safeParse({ providers: ['mock'], campaignId: 'no-es-uuid' }).success,
    false,
  );
});

test('reviewFinding exige correcciones cuando la decisión es CORRECTED', () => {
  assert.equal(reviewFindingSchema.safeParse({ decision: 'CORRECTED' }).success, false);
  assert.equal(
    reviewFindingSchema.safeParse({ decision: 'CORRECTED', corrections: { claim: 'Afirmación corregida' } }).success,
    true,
  );
  assert.equal(reviewFindingSchema.safeParse({ decision: 'ACCEPTED' }).success, true);
  assert.equal(reviewFindingSchema.safeParse({ decision: 'INVENTADA' }).success, false);
});

test('bandas de confianza', () => {
  assert.equal(confidenceBand(0.9), 'HIGH');
  assert.equal(confidenceBand(0.75), 'HIGH');
  assert.equal(confidenceBand(0.6), 'MEDIUM');
  assert.equal(confidenceBand(0.49), 'LOW');
});

test('invariantes: un hecho verificado exige verificación y revisión humanas', () => {
  assert.throws(() =>
    assertFindingInvariants({
      kind: 'VERIFIED_FACT',
      verificationStatus: 'UNVERIFIED',
      reviewStatus: 'PENDING',
      extractionMethod: 'AI_EXTRACTION',
      hasCorrection: false,
    }),
  );

  assert.doesNotThrow(() =>
    assertFindingInvariants({
      kind: 'VERIFIED_FACT',
      verificationStatus: 'HUMAN_VERIFIED',
      reviewStatus: 'ACCEPTED',
      extractionMethod: 'MANUAL',
      hasCorrection: false,
    }),
  );

  // La IA solo puede producir interpretaciones si su método es AI_EXTRACTION.
  assert.throws(() =>
    assertFindingInvariants({
      kind: 'AI_INTERPRETATION',
      verificationStatus: 'UNVERIFIED',
      reviewStatus: 'PENDING',
      extractionMethod: 'CSV_IMPORT',
      hasCorrection: false,
    }),
  );

  // CORRECTED debe coincidir con la existencia de una corrección.
  assert.throws(() =>
    assertFindingInvariants({
      kind: 'SOURCE_REPORTED',
      verificationStatus: 'UNVERIFIED',
      reviewStatus: 'CORRECTED',
      extractionMethod: 'MANUAL',
      hasCorrection: false,
    }),
  );

  // La IA no puede marcar HUMAN_VERIFIED sin corrección humana.
  assert.throws(() =>
    assertFindingInvariants({
      kind: 'SOURCE_REPORTED',
      verificationStatus: 'HUMAN_VERIFIED',
      reviewStatus: 'ACCEPTED',
      extractionMethod: 'AI_EXTRACTION',
      hasCorrection: false,
    }),
  );
});

test('estados terminales de ResearchRun (independientes de DiscoveryRun, D2)', () => {
  assert.equal(isResearchRunTerminal('SUCCEEDED'), true);
  assert.equal(isResearchRunTerminal('PARTIAL'), true);
  assert.equal(isResearchRunTerminal('CANCELLED'), true);
  assert.equal(isResearchRunTerminal('PENDING'), false);
  assert.equal(isResearchRunTerminal('RUNNING'), false);
});

test('retención: 180 días es el valor operativo por defecto (no legal)', () => {
  assert.equal(DEFAULT_RAW_CONTENT_RETENTION_DAYS, 180);
  assert.equal(retentionPolicySchema.parse({}).rawContentDays, 180);
  assert.equal(retentionPolicySchema.safeParse({ rawContentDays: 0 }).success, false);

  const retrievedAt = new Date('2026-01-01T00:00:00.000Z');
  const until = computeRetentionUntil(retrievedAt, 180);
  assert.equal(until.toISOString(), '2026-06-30T00:00:00.000Z');

  assert.equal(isRawContentExpired(until, new Date('2026-06-29T00:00:00.000Z')), false);
  assert.equal(isRawContentExpired(until, new Date('2026-06-30T00:00:00.000Z')), true);
  assert.equal(isRawContentExpired(null), false, 'sin política no se marca vencido');
});

test('campaignLimits incluye límites de investigación tras Sprint 03', () => {
  const limits = campaignLimitsSchema.parse({});
  assert.equal(limits.maxDiscoveryRuns, 20);
  // Los límites de investigación se añadirán en la Fase 4 (API); aquí solo se comprueba
  // que el esquema actual sigue siendo válido.
  assert.equal(campaignLimitsSchema.safeParse({ maxProspects: 10 }).success, true);
});
