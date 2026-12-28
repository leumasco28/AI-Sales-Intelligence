import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBackfill } from '../src/backfill.js';

test('planBackfill calcula normalizedName y dedupeKey por dominio', () => {
  const plan = planBackfill([
    { id: 'a', companyName: 'Acme S.A.S.', domain: 'https://www.acme.com/contacto', city: 'Bogotá', country: 'Colombia' },
    { id: 'b', companyName: 'Otra Empresa', domain: 'otra.co', city: null, country: null },
  ]);

  assert.equal(plan.updates[0]?.dedupeKey, 'domain:acme.com');
  assert.equal(plan.updates[0]?.normalizedName, 'acme');
  assert.equal(plan.collisions.length, 0);
});

test('planBackfill usa nombre + ciudad + país sin dominio', () => {
  const plan = planBackfill([
    { id: 'a', companyName: 'Delta Ltda', domain: null, city: 'Cali', country: 'Colombia' },
  ]);
  assert.equal(plan.updates[0]?.dedupeKey, 'name:delta|cali|colombia');
});

test('planBackfill NO fusiona colisiones: conserva registros y sufija -dupN', () => {
  const plan = planBackfill([
    { id: 'a', companyName: 'Acme', domain: 'acme.com', city: null, country: null },
    { id: 'b', companyName: 'Acme S.A.S.', domain: 'https://acme.com', city: null, country: null },
    { id: 'c', companyName: 'Acme', domain: 'WWW.ACME.COM', city: null, country: null },
  ]);

  assert.deepEqual(
    plan.updates.map((u) => u.dedupeKey),
    ['domain:acme.com', 'domain:acme.com-dup2', 'domain:acme.com-dup3'],
  );
  assert.equal(plan.updates[1]?.collidedWith, 'domain:acme.com');
  assert.equal(plan.collisions.length, 1);
  assert.deepEqual(plan.collisions[0]?.ids, ['a', 'b', 'c']);
  assert.equal(new Set(plan.updates.map((u) => u.dedupeKey)).size, 3, 'todas las claves finales son únicas');
});

test('planBackfill es determinista con lista vacía', () => {
  assert.deepEqual(planBackfill([]), { updates: [], collisions: [] });
});
