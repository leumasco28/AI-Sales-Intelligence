import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDedupeKey,
  buildSourceKey,
  normalizeSourceUrl,
  SOURCE_KEY_MAX_LENGTH,
} from '@ai-sales/shared';
import { buildFindingKey } from '@ai-sales/database';

test('normalizeSourceUrl es sintáctica: no unifica hosts ni rutas distintas', () => {
  assert.equal(normalizeSourceUrl('HTTPS://ACME.COM'), 'https://acme.com');
  assert.equal(normalizeSourceUrl('https://acme.com:443/'), 'https://acme.com');
  assert.equal(normalizeSourceUrl('https://acme.com/contacto#equipo'), 'https://acme.com/contacto');

  // No son la misma URL técnica (y por tanto tampoco la misma sourceKey).
  assert.notEqual(normalizeSourceUrl('https://acme.com'), normalizeSourceUrl('https://www.acme.com'));
  assert.notEqual(normalizeSourceUrl('https://acme.com/a?x=1&y=2'), normalizeSourceUrl('https://acme.com/a?y=2&x=1'));

  assert.equal(normalizeSourceUrl('ftp://acme.com'), null);
  assert.equal(normalizeSourceUrl('no es url'), null);
  assert.equal(normalizeSourceUrl(''), null);
});

test('sourceKey es técnica y determinista; no decide identidad de negocio', () => {
  const a = buildSourceKey('csv', 'https://acme.com/contacto');
  const b = buildSourceKey('csv', 'https://ACME.com/contacto#x');
  assert.equal(a, b, 'misma fuente normalizada ⇒ misma clave técnica');

  const otherProvider = buildSourceKey('mock', 'https://acme.com/contacto');
  assert.notEqual(a, otherProvider, 'el proveedor forma parte de la clave');

  // Dos URLs que lógicamente podrían ser la misma empresa tienen claves distintas:
  // eso demuestra que sourceKey NO es identidad lógica de fuente.
  assert.notEqual(
    buildSourceKey('csv', 'https://acme.com'),
    buildSourceKey('csv', 'https://www.acme.com'),
  );
});

test('la deduplicación de prospectos sí es lógica (dominio normalizado)', () => {
  const one = buildDedupeKey({ companyName: 'Acme S.A.S.', domain: 'https://www.ACME.com/a' });
  const two = buildDedupeKey({ companyName: 'ACME', domain: 'acme.com' });
  assert.equal(one, two);
  assert.equal(one, 'domain:acme.com');
});

test('sourceKey se trunca con hash sin superar 300 caracteres', () => {
  const longUrl = `https://acme.com/${'a'.repeat(400)}`;
  const key = buildSourceKey('csv', longUrl);
  assert.ok(key.length <= SOURCE_KEY_MAX_LENGTH);
  assert.equal(key, buildSourceKey('csv', longUrl), 'determinista');
  assert.notEqual(key, buildSourceKey('csv', `${longUrl}b`), 'dos URLs largas distintas no colisionan');
});

test('sin URL se exige un identificador de respaldo', () => {
  assert.throws(() => buildSourceKey('manual', null), /fallbackId/);
  assert.match(buildSourceKey('manual', null, 'abc123'), /^note:abc123$/);
});

test('findingKey es determinista e insensible a mayúsculas/espacios del claim', () => {
  const a = buildFindingKey({ category: 'ACTIVITY', claim: 'Fabrica  equipos', sourceUrl: 'https://acme.com' });
  const b = buildFindingKey({ category: 'ACTIVITY', claim: 'fabrica equipos', sourceUrl: 'https://acme.com' });
  const c = buildFindingKey({ category: 'ACTIVITY', claim: 'Fabrica equipos', sourceUrl: 'https://otra.com' });

  assert.equal(a, b);
  assert.notEqual(a, c, 'la fuente forma parte de la clave');
  assert.match(a, /^[a-f0-9]{64}$/);
});
