import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_RUBRICS,
  KMUFFIS_RUBRIC,
  REGIO_RUBRIC,
  totalWeight,
} from '../src/research/rubric-definitions.js';

/** Reglas de las rúbricas comerciales iniciales (Fase 2). */

test('las dos rúbricas suman exactamente 100', () => {
  assert.equal(totalWeight(REGIO_RUBRIC), 100);
  assert.equal(totalWeight(KMUFFIS_RUBRIC), 100);
  assert.equal(INITIAL_RUBRICS.length, 2);
});

test('cada criterio está completo y documentado', () => {
  for (const rubric of INITIAL_RUBRICS) {
    const keys = new Set<string>();
    for (const criterion of rubric.criteria) {
      assert.ok(criterion.weight > 0, `${rubric.name}/${criterion.key}: peso positivo`);
      assert.ok(criterion.description.length > 20, `${rubric.name}/${criterion.key}: descripción`);
      assert.ok(criterion.expectedEvidence.length > 10, `${rubric.name}/${criterion.key}: evidencias esperadas`);
      assert.ok(criterion.unknownRule.length > 5, `${rubric.name}/${criterion.key}: regla de desconocido`);
      assert.equal(keys.has(criterion.key), false, `clave duplicada ${criterion.key}`);
      keys.add(criterion.key);
    }
    assert.ok(rubric.criteria.some((criterion) => criterion.required), `${rubric.name}: al menos un imprescindible`);
  }
});

test('las rúbricas son distintas y cada una pertenece a un negocio', () => {
  assert.notEqual(REGIO_RUBRIC.businessName, KMUFFIS_RUBRIC.businessName);
  assert.notDeepEqual(
    REGIO_RUBRIC.criteria.map((criterion) => criterion.key),
    KMUFFIS_RUBRIC.criteria.map((criterion) => criterion.key),
  );
  assert.equal(REGIO_RUBRIC.version, 1);
  assert.equal(KMUFFIS_RUBRIC.version, 1);
});

test('no se inventan precios ni capacidades en las definiciones', () => {
  for (const rubric of INITIAL_RUBRICS) {
    const text = JSON.stringify(rubric);
    // Las definiciones describen criterios; un precio confirmado solo vive en el catálogo.
    assert.doesNotMatch(text, /COP\s?\d/);
  }
});
