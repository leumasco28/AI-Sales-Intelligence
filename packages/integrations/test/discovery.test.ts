import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CsvDiscoveryProvider,
  DiscoveryProviderRegistry,
  HttpSearchProvider,
  MockDiscoveryProvider,
} from '@ai-sales/integrations';

const CSV = [
  'company_name,domain,city,country,source_url',
  'Acme S.A.S.,https://www.acme.com/contacto,Bogotá,Colombia,https://directorio.example/acme',
  '"Comercial, Andina",comercial-andina.co,Medellín,Colombia,',
  'Sin Dominio Ltda.,,,Cali,',
].join('\n');

test('CsvDiscoveryProvider devuelve la estructura NormalizedCompany', async () => {
  const provider = new CsvDiscoveryProvider(CSV);
  assert.equal(provider.isConfigured(), true);
  assert.equal(provider.requiresApiKey, false);

  const results = await provider.discover({ limit: 10 });
  assert.equal(results.length, 3);

  const [acme, andina, sinDominio] = results;
  assert.equal(acme?.companyName, 'Acme S.A.S.');
  assert.equal(acme?.domain, 'acme.com', 'el dominio debe llegar normalizado');
  assert.equal(acme?.sourceUrl, 'https://directorio.example/acme');
  assert.match(acme?.retrievedAt ?? '', /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(acme?.providerId, 'csv');
  assert.equal(andina?.companyName, 'Comercial, Andina');
  assert.equal(sinDominio?.domain, null);
});

test('CsvDiscoveryProvider respeta el límite de la consulta', async () => {
  const provider = new CsvDiscoveryProvider(CSV);
  const results = await provider.discover({ limit: 2 });
  assert.equal(results.length, 2);
});

test('CsvDiscoveryProvider no se considera configurado con texto vacío', async () => {
  const provider = new CsvDiscoveryProvider('   ');
  assert.equal(provider.isConfigured(), false);
  assert.deepEqual(await provider.discover({ limit: 5 }), []);
});

test('MockDiscoveryProvider es determinista y respeta industrias y límites', async () => {
  const provider = new MockDiscoveryProvider();
  const first = await provider.discover({ industries: ['logística'], limit: 2 });
  const second = await provider.discover({ industries: ['logística'], limit: 2 });

  assert.equal(first.length, 2);
  assert.deepEqual(
    first.map((item) => item.companyName),
    second.map((item) => item.companyName),
  );
  assert.ok(first.every((item) => item.industry === 'logística'));
  assert.ok(first.every((item) => item.providerId === 'mock'));
  assert.ok(first.every((item) => item.confidence < 1));
});

test('los proveedores externos con clave quedan deshabilitados por defecto', () => {
  const registry = new DiscoveryProviderRegistry()
    .register(new CsvDiscoveryProvider(CSV))
    .register(new MockDiscoveryProvider())
    .register(new HttpSearchProvider('', undefined));

  const enabledIds = registry.enabled().map((provider) => provider.id);
  assert.deepEqual(enabledIds.sort(), ['csv', 'mock']);
  assert.equal(registry.get('http-search')?.isConfigured(), false);
});

test('el registro reporta ids desconocidos sin inventar proveedores', () => {
  const registry = new DiscoveryProviderRegistry().register(new CsvDiscoveryProvider(CSV));
  const { selected, unknown } = registry.select(['csv', 'no-existe']);

  assert.deepEqual(selected.map((provider) => provider.id), ['csv']);
  assert.deepEqual(unknown, ['no-existe']);
});

test('sin selección explícita se usan solo los proveedores configurados', () => {
  const registry = new DiscoveryProviderRegistry()
    .register(new MockDiscoveryProvider())
    .register(new HttpSearchProvider('https://busqueda.example', 'clave'));

  const { selected } = registry.select(undefined);
  assert.deepEqual(selected.map((provider) => provider.id).sort(), ['http-search', 'mock']);
});
