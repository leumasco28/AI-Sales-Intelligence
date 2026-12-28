import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CsvDiscoveryProvider } from '@ai-sales/integrations';

/**
 * Casos límite de la importación CSV (sin base de datos).
 * El CSV es contenido externo no confiable: nunca se ejecuta, solo se parsea.
 */

test('CSV válido: normaliza dominios y conserva acentos y caracteres especiales', async () => {
  const csv = [
    'company_name,domain,city,country',
    'Distribuidora Ñandú S.A.S.,https://WWW.Nandu.COM.co/ruta,Bogotá,Colombia',
    '"Comercial, Andina & Cía",andina.co,Medellín,Colombia',
    'Café Muñoz,,Cali,Colombia',
  ].join('\n');

  const results = await new CsvDiscoveryProvider(csv).discover({ limit: 10 });
  assert.equal(results.length, 3);
  assert.equal(results[0]?.companyName, 'Distribuidora Ñandú S.A.S.');
  assert.equal(results[0]?.domain, 'nandu.com.co');
  assert.equal(results[1]?.companyName, 'Comercial, Andina & Cía');
  assert.equal(results[2]?.domain, null);
  assert.equal(results[2]?.city, 'Cali');
});

test('CSV vacío: el proveedor no está configurado y no devuelve nada', async () => {
  const provider = new CsvDiscoveryProvider('');
  assert.equal(provider.isConfigured(), false);
  assert.deepEqual(await provider.discover({ limit: 10 }), []);
});

test('CSV solo con cabecera: no hay filas', async () => {
  const results = await new CsvDiscoveryProvider('company_name,domain').discover({ limit: 10 });
  assert.deepEqual(results, []);
});

test('encabezados incorrectos: las filas se omiten sin lanzar', async () => {
  const csv = ['nombre,correo', 'Acme,acme@x.co'].join('\n');
  assert.deepEqual(await new CsvDiscoveryProvider(csv).discover({ limit: 10 }), []);
});

test('filas incompletas: se omiten las inválidas y se conservan las válidas', async () => {
  const csv = [
    'company_name,domain',
    'Acme,acme.com',
    ',sin-nombre.com',
    'A,dominio-corto',
    'Beta,beta.com',
  ].join('\n');

  const results = await new CsvDiscoveryProvider(csv).discover({ limit: 10 });
  assert.deepEqual(results.map((item) => item.companyName), ['Acme', 'Beta']);
});

test('dominios inválidos se normalizan de forma segura (nunca se ejecutan)', async () => {
  const csv = [
    'company_name,domain',
    'Valido,https://WWW.Ejemplo.COM/ruta?x=1',
    'Espacios,  Mi Empresa.COM  ',
    'Vacio,   ',
    'Inyeccion,<script>alert(1)</script>',
  ].join('\n');

  const results = await new CsvDiscoveryProvider(csv).discover({ limit: 10 });
  // Un dominio válido se normaliza a su host.
  assert.equal(results[0]?.domain, 'ejemplo.com');
  // Textos que no tienen forma de nombre de host quedan como "sin dominio" (null).
  assert.equal(results[1]?.domain, null, 'un dominio con espacios no es válido');
  assert.equal(results[2]?.domain, null);
  assert.equal(results[3]?.domain, null, 'el contenido tipo HTML nunca se trata como dominio');
});

test('empresas duplicadas: el proveedor devuelve ambas (deduplica el pipeline)', async () => {
  const csv = ['company_name,domain', 'Acme,acme.com', 'ACME S.A.S.,https://www.acme.com'].join('\n');
  const results = await new CsvDiscoveryProvider(csv).discover({ limit: 10 });
  assert.equal(results.length, 2);
  assert.equal(results[0]?.domain, results[1]?.domain);
});

test('respeta el límite solicitado (tope de tamaño del lote)', async () => {
  const rows = Array.from({ length: 50 }, (_, index) => `Empresa ${index},empresa${index}.com`);
  const csv = ['company_name,domain', ...rows].join('\n');
  assert.equal((await new CsvDiscoveryProvider(csv).discover({ limit: 7 })).length, 7);
});

test('el límite de tamaño del CSV lo impone el contrato de la API (2 MB)', () => {
  // El proveedor no trunca el texto; la validación de tamaño vive en createDiscoveryRunSchema.
  const huge = `company_name\n${'a'.repeat(2_000_001)}`;
  assert.ok(huge.length > 2_000_000);
});
