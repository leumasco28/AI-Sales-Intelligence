import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRuns, toComparable } from '@ai-sales/database';

const finding = (overrides: Partial<{ findingKey: string; claim: string; kind: string; confidence: number; reviewStatus: string; verificationStatus: string }>) =>
  toComparable({
    findingKey: 'k1',
    claim: 'Afirmación',
    kind: 'SOURCE_REPORTED',
    confidence: 0.5,
    reviewStatus: 'PENDING',
    verificationStatus: 'UNVERIFIED',
    ...overrides,
  });

test('compareRuns detecta nuevas, cambiadas, corregidas y retiradas', () => {
  const previous = [
    finding({ findingKey: 'igual' }),
    finding({ findingKey: 'cambiada', confidence: 0.4 }),
    finding({ findingKey: 'corregida', reviewStatus: 'PENDING' }),
    finding({ findingKey: 'retirada' }),
  ];
  const current = [
    finding({ findingKey: 'igual' }),
    finding({ findingKey: 'cambiada', confidence: 0.8 }),
    finding({ findingKey: 'corregida', reviewStatus: 'ACCEPTED', verificationStatus: 'HUMAN_VERIFIED' }),
    finding({ findingKey: 'nueva' }),
  ];

  const result = compareRuns(previous, current);
  assert.deepEqual(result.added, ['nueva']);
  assert.deepEqual(result.changed, ['cambiada']);
  assert.deepEqual(result.corrected, ['corregida']);
  assert.deepEqual(result.removed, ['retirada']);
  assert.equal(result.unchanged, 1);
});

test('compareRuns con listas vacías no inventa cambios', () => {
  assert.deepEqual(compareRuns([], []), { added: [], changed: [], corrected: [], removed: [], unchanged: 0 });
});
