import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareAssessments } from '../src/lib/compareAssessments.js';
import type { AssessmentItem } from '../src/services/research.js';

const assessment = (overrides: Partial<AssessmentItem>): AssessmentItem => ({
  id: 'a1',
  businessProfileId: 'biz-1',
  businessProfile: { id: 'biz-1', name: 'El Regio' },
  researchRunId: 'run-1',
  rubricId: 'rub-1',
  rubricVersion: 1,
  status: 'COMPLETED',
  fitLevel: 'MEDIUM',
  score: 60,
  confidence: 0.6,
  rationale: 'Razón',
  criteria: [
    { key: 'cafe', name: 'Café', weight: 50, score: 4, weightedScore: 200, justification: 'Tiene cafetería', evidenceIds: ['e1'], uncertainty: null },
    { key: 'eventos', name: 'Eventos', weight: 50, score: 2, weightedScore: 100, justification: 'Pocos eventos', evidenceIds: [], uncertainty: null },
  ],
  recommendedProducts: [],
  missingInfo: [],
  reviewedAt: null,
  createdAt: '2026-12-29T00:00:00.000Z',
  ...overrides,
});

test('comparación: detecta criterios nuevos, modificados, corregidos y sin datos', () => {
  const before = assessment({});
  const after = assessment({
    id: 'a2',
    score: 75,
    criteria: [
      { key: 'cafe', name: 'Café', weight: 50, score: 4, weightedScore: 200, justification: 'Tiene cafetería', evidenceIds: ['e1'], uncertainty: null },
      { key: 'eventos', name: 'Eventos', weight: 50, score: null, weightedScore: null, justification: 'Sin datos ahora', evidenceIds: [], uncertainty: 'Sin evidencia' },
      { key: 'volumen', name: 'Volumen', weight: 0, score: 3, weightedScore: 0, justification: 'Nuevo criterio', evidenceIds: [], uncertainty: null },
    ],
  });

  const result = compareAssessments(before, after);
  assert.equal(result.comparable, true);
  assert.equal(result.scoreDelta, 15);
  assert.equal(result.summary.added, 1);
  assert.equal(result.summary.unchanged, 1);
  assert.equal(result.summary.missing, 1);
  assert.equal(result.criteria.find((criterion) => criterion.key === 'eventos')?.change, 'MISSING_DATA');
});

test('comparación: no equipara rúbricas distintas y lo advierte', () => {
  const result = compareAssessments(assessment({}), assessment({ id: 'a2', rubricVersion: 2 }));
  assert.equal(result.comparable, false);
  assert.ok(result.warnings.some((warning) => warning.includes('Rúbricas distintas')));
});

test('comparación: entre negocios diferentes advierte que es orientativa', () => {
  const result = compareAssessments(
    assessment({}),
    assessment({ id: 'a2', businessProfileId: 'biz-2', businessProfile: { id: 'biz-2', name: 'KMuffis' } }),
  );
  assert.equal(result.comparable, false);
  assert.ok(result.warnings.some((warning) => warning.includes('Negocios distintos')));
});

test('comparación: una evaluación sin puntuación no produce diferencia numérica', () => {
  const result = compareAssessments(assessment({ score: null }), assessment({ id: 'a2', score: 40 }));
  assert.equal(result.scoreDelta, null);
  assert.ok(result.warnings.some((warning) => warning.includes('no tiene puntuación')));
});
