import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDomain } from '../src/lib/domain.js';
import { parseCsv } from '../src/lib/csv.js';
import { hashContent, stableStringify } from '../src/lib/content-hash.js';
import { slugify } from '../src/lib/slug.js';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import { hasAtLeastRole, buildDedupeKey, normalizeDomain as normalizeDomainShared, normalizeCompanyName } from '@ai-sales/shared';
import { normalizeCompanyName as normalizeCompanyNameApi } from '../src/modules/prospects/prospects.service.js';

test('normalizeDomain limpia protocolo, www, ruta y puerto', () => {
  assert.equal(normalizeDomain('https://www.Acme.COM.co/about?x=1'), 'acme.com.co');
  assert.equal(normalizeDomain('acme.com:8080'), 'acme.com');
  assert.equal(normalizeDomain('  ACME.com.  '), 'acme.com');
  assert.equal(normalizeDomain(''), null);
  assert.equal(normalizeDomain(null), null);
  assert.equal(normalizeDomain('   '), null);
});

test('normalizeDomain deja igual los dominios ya normalizados (idempotente)', () => {
  const once = normalizeDomain('https://WWW.Example.org/path');
  assert.equal(once, 'example.org');
  assert.equal(normalizeDomain(once), once);
});

test('normalizeCompanyName de la API usa el normalizador compartido', () => {
  // La API reexporta el normalizador de @ai-sales/shared (Sprint 02): colapsa espacios,
  // quita acentos/puntuación y sufijos societarios.
  assert.equal(normalizeCompanyNameApi('  Distribuidora   Andina S.A.S '), 'distribuidora andina');
});

test('normalizeCompanyName compartido elimina sufijos societarios y puntuación', () => {
  assert.equal(normalizeCompanyName('Distribuidora Andina S.A.S.'), 'distribuidora andina');
  assert.equal(normalizeCompanyName('ACME Corp'), 'acme');
  assert.equal(normalizeCompanyName('Panadería La Ñandú Ltda'), 'panaderia la nandu');
});

test('buildDedupeKey prioriza el dominio y cae al nombre normalizado', () => {
  assert.equal(buildDedupeKey({ companyName: 'Acme S.A.S.', domain: 'https://www.ACME.com/x' }), 'domain:acme.com');
  assert.equal(buildDedupeKey({ companyName: 'Acme S.A.S.', domain: null }), 'name:acme');
  // Dos empresas sin dominio con el mismo nombre normalizado son la misma clave.
  assert.equal(
    buildDedupeKey({ companyName: 'Servicios Delta Ltda', domain: '' }),
    buildDedupeKey({ companyName: 'SERVICIOS DELTA', domain: null }),
  );
  // Distinto nombre sin dominio produce clave distinta.
  assert.notEqual(buildDedupeKey({ companyName: 'Alfa', domain: null }), buildDedupeKey({ companyName: 'Beta', domain: null }));
});

test('normalizeDomain compartido coincide con el de la API', () => {
  for (const input of ['https://WWW.Example.org/a', 'example.org:443', ' example.org. ', '']) {
    assert.equal(normalizeDomainShared(input), normalizeDomain(input));
  }
  assert.equal(normalizeDomainShared('https://WWW.Example.org/a'), 'example.org');
});

test('parseCsv soporta comillas, comas y saltos de línea internos', () => {
  const csv = [
    'company_name,domain,city',
    'Acme,acme.com,Bogotá',
    '"Comercial, S.A.S.",comercial.co,"Medellín"',
    '"Texto con ""comillas""","multi.com","Línea 1',
    'Línea 2"',
  ].join('\r\n');

  const rows = parseCsv(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.company_name, 'Acme');
  assert.equal(rows[1]?.company_name, 'Comercial, S.A.S.');
  assert.equal(rows[2]?.company_name, 'Texto con "comillas"');
  assert.equal(rows[2]?.city, 'Línea 1\nLínea 2');
});

test('parseCsv ignora BOM y filas vacías', () => {
  const rows = parseCsv('\uFEFFcompany_name\nAcme\n\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.company_name, 'Acme');
});

test('stableStringify es determinista sin importar el orden de claves', () => {
  const a = { b: 2, a: { d: 4, c: 3 } };
  const b = { a: { c: 3, d: 4 }, b: 2 };
  assert.equal(stableStringify(a), stableStringify(b));
});

test('hashContent detecta cambios de contenido', () => {
  const original = { message: 'Hola', price: 100 };
  const same = { price: 100, message: 'Hola' };
  const changed = { message: 'Hola', price: 101 };

  assert.equal(hashContent(original), hashContent(same));
  assert.notEqual(hashContent(original), hashContent(changed));
  assert.match(hashContent(original), /^[a-f0-9]{64}$/);
});

test('slugify normaliza acentos y símbolos', () => {
  assert.equal(slugify('Distribuidora Andina S.A.S.'), 'distribuidora-andina-s-a-s');
  assert.equal(slugify('  Ñandú & Cía  '), 'nandu-cia');
});

test('hashPassword genera sal distinta y verifyPassword valida', async () => {
  const h1 = await hashPassword('Contraseña123');
  const h2 = await hashPassword('Contraseña123');
  assert.notEqual(h1, h2, 'dos hashes de la misma contraseña deben diferir (sal aleatoria)');
  assert.equal(await verifyPassword('Contraseña123', h1), true);
  assert.equal(await verifyPassword('Contraseña124', h1), false);
  assert.equal(await verifyPassword('Contraseña123', 'formato-invalido'), false);
});

test('jerarquía de roles respeta el mínimo exigido', () => {
  assert.equal(hasAtLeastRole('ORGANIZATION_ADMIN', 'MANAGER'), true);
  assert.equal(hasAtLeastRole('VIEWER', 'MANAGER'), false);
  assert.equal(hasAtLeastRole('RESEARCHER', 'RESEARCHER'), true);
  assert.equal(hasAtLeastRole('SUPERADMIN', 'ORGANIZATION_ADMIN'), true);
});
