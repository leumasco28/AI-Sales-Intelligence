import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertRubricBelongsToBusiness,
  assessmentProposalSchema,
  computeAssessment,
  rubricSchema,
  type Rubric,
} from '../src/research/assessment.js';

const REGIO = '11111111-1111-4111-8111-111111111111';
const KMUFFIS = '22222222-2222-4222-8222-222222222222';

const rubric = (businessProfileId: string, version = 1): Rubric =>
  rubricSchema.parse({
    id: '33333333-3333-4333-8333-333333333333',
    businessProfileId,
    name: 'Rúbrica de prueba',
    version,
    criteria: [
      { key: 'oficinas', name: 'Número de oficinas', type: 'COUNT_BAND', weight: 3, required: true },
      { key: 'eventos', name: 'Organiza eventos', type: 'BOOLEAN', weight: 2 },
      { key: 'sector', name: 'Sector afín', type: 'SECTOR_MATCH', weight: 1 },
    ],
  });

const proposal = (criteria: unknown[], extra: Record<string, unknown> = {}) =>
  assessmentProposalSchema.parse({
    criteria,
    rationale: 'Justificación general de la evaluación.',
    missingInfo: [],
    recommendedProductIds: [],
    confidence: 0.6,
    ...extra,
  });

test('evaluación: el total se calcula como media ponderada explicable', () => {
  const result = computeAssessment(
    rubric(REGIO),
    proposal([
      { criterionKey: 'oficinas', score: 4, justification: 'Cinco sedes según la web.', evidenceIds: ['e1'] },
      { criterionKey: 'eventos', score: 2, justification: 'Organiza ferias una vez al año.', evidenceIds: [] },
      { criterionKey: 'sector', score: 5, justification: 'Sector hotelero afín.', evidenceIds: ['e2'] },
    ]),
  );

  // (4*3 + 2*2 + 5*1) / 6 = 21/6 = 3.5 → 70 sobre 100
  assert.equal(result.score, 70);
  assert.equal(result.fitLevel, 'HIGH');
  assert.equal(result.recommendation, 'REVISAR_HUMANO');
  assert.equal(result.criteria.every((item) => item.justification.length > 5), true);
  assert.deepEqual(result.missingCriteria, []);
  assert.equal(result.rubricVersion, 1);
});

test('evaluación: sin ninguna puntuación el resultado es desconocido (null), nunca 0', () => {
  const result = computeAssessment(
    rubric(REGIO),
    proposal([
      { criterionKey: 'oficinas', score: null, justification: 'Sin datos.', evidenceIds: [] },
      { criterionKey: 'eventos', score: null, justification: 'Sin datos.', evidenceIds: [] },
      { criterionKey: 'sector', score: null, justification: 'Sin datos.', evidenceIds: [] },
    ]),
  );
  assert.equal(result.score, null, 'un 0 aparentaría un mal encaje inexistente');
  assert.equal(result.fitLevel, 'UNKNOWN');
  assert.equal(result.recommendation, 'REVISAR_HUMANO');
});

test('evaluación: un criterio imprescindible sin datos deja la puntuación en null', () => {
  const result = computeAssessment(
    rubric(REGIO),
    proposal([
      { criterionKey: 'eventos', score: 2, justification: 'Organiza ferias.', evidenceIds: [] },
    ]),
  );
  assert.equal(result.score, null);
  assert.equal(result.fitLevel, 'UNKNOWN');
  assert.deepEqual(result.missingCriteria, ['oficinas', 'sector']);
  assert.equal(result.recommendation, 'REVISAR_HUMANO', 'nunca decide solo');
});

test('evaluación: criterios sin evidencia se marcan con incertidumbre', () => {
  const result = computeAssessment(
    rubric(REGIO),
    proposal([
      { criterionKey: 'oficinas', score: 3, justification: 'Tres oficinas.', evidenceIds: [] },
      { criterionKey: 'eventos', score: null, justification: 'No se encontró información.', evidenceIds: [] },
      { criterionKey: 'sector', score: 4, justification: 'Hotel.', evidenceIds: ['e1'] },
    ]),
  );
  const eventos = result.criteria.find((item) => item.key === 'eventos')!;
  assert.equal(eventos.score, null);
  assert.equal(eventos.uncertainty, 'Sin evidencia');
  assert.equal(result.score !== null, true, 'un criterio no imprescindible sin datos no bloquea el total');
});

test('evaluación: no se puede recomendar un producto que no existe en el negocio', () => {
  const bad = proposal([], { recommendedProductIds: ['producto-inventado'] });
  assert.throws(
    () => computeAssessment(rubric(REGIO), bad, { catalogProductIds: ['regio-250'] }),
    /inexistente/,
  );
  assert.doesNotThrow(() => computeAssessment(rubric(REGIO), proposal([], { recommendedProductIds: ['regio-250'] }), { catalogProductIds: ['regio-250'] }));
});

test('evaluación: cada negocio tiene su propia rúbrica y versión', () => {
  const regio = rubric(REGIO, 3);
  const kmuffis = rubric(KMUFFIS, 1);
  assert.doesNotThrow(() => assertRubricBelongsToBusiness(regio, REGIO));
  assert.throws(() => assertRubricBelongsToBusiness(regio, KMUFFIS), /no pertenece al negocio/);

  // Dos evaluaciones del mismo negocio con versiones distintas son válidas y distinguibles.
  const v1 = computeAssessment(rubric(REGIO, 1), proposal([]));
  const v3 = computeAssessment(regio, proposal([]));
  assert.equal(v1.rubricVersion, 1);
  assert.equal(v3.rubricVersion, 3);
  assert.notEqual(kmuffis.businessProfileId, regio.businessProfileId);
});

test('evaluación: el esquema rechaza una rúbrica sin criterios', () => {
  assert.equal(
    rubricSchema.safeParse({ id: REGIO, businessProfileId: REGIO, name: 'Vacía', version: 1, criteria: [] }).success,
    false,
  );
});
