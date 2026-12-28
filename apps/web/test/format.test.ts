import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDuration,
  isRunActive,
  parseProviderStats,
  possibleDuplicateFromNote,
  statusLabel,
  summarizeCounts,
  CAMPAIGN_STATUS_LABELS,
  DISCOVERY_STATUS_LABELS,
} from '../src/lib/format.js';
import { buildQuery, newIdempotencyKey } from '../src/lib/query.js';

test('statusLabel traduce estados conocidos y tolera desconocidos', () => {
  assert.equal(statusLabel(CAMPAIGN_STATUS_LABELS, 'DRAFT').label, 'Borrador');
  assert.equal(statusLabel(DISCOVERY_STATUS_LABELS, 'PARTIAL').tone, 'warning');
  assert.deepEqual(statusLabel({}, 'RARO'), { label: 'RARO', tone: 'neutral' });
  assert.deepEqual(statusLabel({}, null), { label: 'Desconocido', tone: 'neutral' });
});

test('formatDuration está en ms, s o min sin valores negativos', () => {
  assert.equal(formatDuration(850), '850 ms');
  assert.equal(formatDuration(12_000), '12.0 s');
  assert.equal(formatDuration(180_000), '3 min');
  assert.equal(formatDuration(-1), '—');
  assert.equal(formatDuration(null), '—');
});

test('parseProviderStats valida la forma del JSON guardado', () => {
  assert.deepEqual(parseProviderStats(null), []);
  assert.deepEqual(parseProviderStats('no-array'), []);
  assert.deepEqual(parseProviderStats([{ sin: 'id' }, 5]), []);
  assert.deepEqual(
    parseProviderStats([{ providerId: 'csv', found: 3, durationMs: 10, error: 'INVALID_CSV' }]),
    [{ providerId: 'csv', found: 3, durationMs: 10, error: 'INVALID_CSV' }],
  );
});

test('isRunActive solo para PENDING y RUNNING', () => {
  assert.equal(isRunActive('PENDING'), true);
  assert.equal(isRunActive('RUNNING'), true);
  for (const status of ['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED', null]) {
    assert.equal(isRunActive(status), false);
  }
});

test('possibleDuplicateFromNote detecta la marca del backend', () => {
  assert.equal(possibleDuplicateFromNote('Coincide por nombre con abc (sin dominio). Revisar manualmente; no se fusiona.'), true);
  assert.equal(possibleDuplicateFromNote('nota normal'), false);
  assert.equal(possibleDuplicateFromNote(null), false);
});

test('summarizeCounts compone las estadísticas del run', () => {
  assert.equal(
    summarizeCounts({ foundCount: 5, createdCount: 3, enrichedCount: 1, duplicateCount: 1, invalidCount: 0 }),
    '5 encontrados · 3 nuevos · 1 enriquecidos · 1 duplicados · 0 descartados',
  );
});

test('buildQuery omite valores vacíos y escapa los presentes', () => {
  assert.equal(buildQuery({ page: 1, status: '', search: undefined, q: 'a b' }), '?page=1&q=a+b');
  assert.equal(buildQuery({}), '');
});

test('newIdempotencyKey genera claves distintas y no vacías', () => {
  const a = newIdempotencyKey();
  const b = newIdempotencyKey();
  assert.ok(a.length >= 8);
  assert.notEqual(a, b);
});
