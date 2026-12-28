import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CsvResearchProvider,
  MANUAL_NOTE_MAX_CHARS,
  ManualNotesProvider,
  MockResearchProvider,
  ResearchProviderError,
  UserUrlProvider,
  createDefaultResearchRegistry,
  isBlockedUrl,
} from '@ai-sales/integrations';
import type {
  ResearchContext,
  ResearchInputs,
  ResearchProviderConfig,
  ResearchProspect,
} from '@ai-sales/integrations';

/**
 * Pruebas de los proveedores de research: sin red, sin base de datos.
 * El contenido de las fuentes es externo y no confiable: solo se compara como texto.
 */

const USER_URL_FLAG = 'RESEARCH_ENABLE_USER_URL';

function makeContext(
  options: {
    prospect?: Partial<ResearchProspect>;
    config?: Partial<ResearchProviderConfig>;
    inputs?: ResearchInputs;
  } = {},
): ResearchContext {
  return {
    organizationId: 'org-test',
    prospect: {
      companyName: 'Acme S.A.S.',
      domain: 'acme.com',
      city: 'Bogotá',
      country: 'Colombia',
      industry: 'logística',
      ...options.prospect,
    },
    config: { maxSources: 10, providers: ['manual'], ...options.config },
    inputs: { ...options.inputs },
  };
}

/** Fija la variable de entorno solo durante la prueba y restaura su valor original. */
async function withUserUrlFlag<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const original = process.env[USER_URL_FLAG];
  try {
    if (value === undefined) delete process.env[USER_URL_FLAG];
    else process.env[USER_URL_FLAG] = value;
    return await run();
  } finally {
    if (original === undefined) delete process.env[USER_URL_FLAG];
    else process.env[USER_URL_FLAG] = original;
  }
}

// ---------------------------------------------------------------------------
// manual
// ---------------------------------------------------------------------------

test('ManualNotesProvider produce una sola fuente MANUAL_NOTE sin URL', async () => {
  const provider = new ManualNotesProvider();
  const ctx = makeContext({ inputs: { notes: '  La empresa fabrica empaques en Bogotá.  ' } });

  assert.equal(provider.isConfigured(ctx), true);
  assert.equal(provider.requiresApiKey, false);
  assert.equal(provider.enabledByDefault, true);

  const sources = await provider.collect(ctx);
  assert.equal(sources.length, 1);
  const [source] = sources;
  assert.equal(source?.kind, 'MANUAL_NOTE');
  assert.equal(source?.url, null);
  assert.equal(source?.providerId, 'manual');
  assert.equal(source?.content, 'La empresa fabrica empaques en Bogotá.');
  assert.match(source?.retrievedAt ?? '', /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(source?.metadata.truncated, false);
});

test('ManualNotesProvider acota el contenido a 20.000 caracteres', async () => {
  const provider = new ManualNotesProvider();
  const longNotes = 'a'.repeat(MANUAL_NOTE_MAX_CHARS + 500);
  const [source] = await provider.collect(makeContext({ inputs: { notes: longNotes } }));

  assert.equal(source?.content.length, MANUAL_NOTE_MAX_CHARS);
  assert.equal(source?.metadata.truncated, true);
  assert.equal(source?.metadata.originalLength, longNotes.length);
});

test('ManualNotesProvider sin notas no está configurado y collect falla', async () => {
  const provider = new ManualNotesProvider();
  const ctx = makeContext({ inputs: { notes: '   ' } });

  assert.equal(provider.isConfigured(ctx), false);
  await assert.rejects(provider.collect(ctx), (error: unknown) => {
    assert.ok(error instanceof ResearchProviderError);
    assert.equal(error.providerId, 'manual');
    return true;
  });
});

// ---------------------------------------------------------------------------
// csv
// ---------------------------------------------------------------------------

const CSV = [
  'company_name,domain,website,industry,city,country,description,source_url',
  '"Distribuidora Ñandú S.A.S.",nandu.com.co,https://www.nandu.com.co,Alimentos,Bogotá,Colombia,"Comercializa, frutas y café",https://directorio.example/nandu',
  '"Comercial, Andina & Cía",andina.co,,Textiles,Medellín,Colombia,"Comillas ""escapadas"" dentro",',
  ',sin-nombre.com,,,,,,',
  'A,dominio-corto.com,,,,,,',
  'Café Muñoz,,,Cafetería,Cali,Colombia,"Café de origen",mailto:ventas@cafe.co',
].join('\n');

test('CsvResearchProvider convierte cada fila válida en una fuente CSV_IMPORT', async () => {
  const provider = new CsvResearchProvider();
  const ctx = makeContext({ inputs: { csv: CSV } });

  assert.equal(provider.isConfigured(ctx), true);
  const sources = await provider.collect(ctx);

  assert.equal(sources.length, 3);
  assert.equal(provider.omittedRows, 2, 'las filas sin nombre o con nombre de un carácter se omiten y se cuentan');
  assert.ok(sources.every((source) => source.kind === 'CSV_IMPORT' && source.providerId === 'csv'));

  const [nandu, andina, cafe] = sources;
  assert.equal(nandu?.title, 'Distribuidora Ñandú S.A.S.');
  assert.equal(nandu?.url, 'https://directorio.example/nandu');
  assert.match(nandu?.content ?? '', /Empresa: Distribuidora Ñandú S\.A\.S\./);
  assert.match(nandu?.content ?? '', /Ciudad: Bogotá/);
  assert.match(nandu?.content ?? '', /Comercializa, frutas y café/, 'las comillas del CSV no se pierden');

  assert.equal(andina?.title, 'Comercial, Andina & Cía');
  assert.equal(andina?.url, null);
  assert.match(andina?.content ?? '', /Comillas "escapadas" dentro/);
  assert.match(andina?.content ?? '', /Ciudad: Medellín/);

  // source_url no http(s) se descarta: nunca se guarda como URL de la fuente.
  assert.equal(cafe?.url, null);
  assert.match(cafe?.content ?? '', /Café de origen/);
});

test('CsvResearchProvider respeta maxSources y no está configurado sin CSV', async () => {
  const provider = new CsvResearchProvider();
  const limited = await provider.collect(makeContext({ inputs: { csv: CSV }, config: { maxSources: 2 } }));
  assert.equal(limited.length, 2);

  const empty = makeContext({ inputs: { csv: '   ' } });
  assert.equal(provider.isConfigured(empty), false);
  await assert.rejects(provider.collect(empty), (error: unknown) => {
    assert.ok(error instanceof ResearchProviderError);
    assert.equal(error.providerId, 'csv');
    return true;
  });
});

// ---------------------------------------------------------------------------
// mock
// ---------------------------------------------------------------------------

test('MockResearchProvider es determinista, sin red y marcado como simulado', async () => {
  const provider = new MockResearchProvider();
  const ctx = makeContext();

  const first = await provider.collect(ctx);
  const second = await provider.collect(ctx);

  assert.ok(first.length >= 2 && first.length <= 3);
  assert.deepEqual(
    first.map((source) => ({ title: source.title, content: source.content })),
    second.map((source) => ({ title: source.title, content: source.content })),
  );
  assert.ok(first.every((source) => source.providerId === 'mock'));
  assert.ok(first.every((source) => source.kind === 'COMPANY_WEBSITE'));
  assert.ok(first.every((source) => source.metadata.simulated === true));
  assert.ok(first.every((source) => /simulado/i.test(source.content)));
  assert.ok(first.every((source) => source.url === null || source.url.startsWith('https://acme.com')));
});

// ---------------------------------------------------------------------------
// user-url
// ---------------------------------------------------------------------------

test('isBlockedUrl rechaza destinos locales, privados y de metadatos', () => {
  for (const blocked of [
    'http://localhost:3000/admin',
    'https://127.0.0.1/',
    'http://192.168.1.10/panel',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.5/',
    'http://172.16.0.1/',
    'file:///etc/passwd',
    'no es una url',
  ]) {
    assert.equal(isBlockedUrl(blocked), true, `${blocked} debe estar bloqueada`);
  }

  for (const allowed of ['https://empresa.com', 'https://sub.empresa.com/ruta?x=1', 'http://8.8.8.8/']) {
    assert.equal(isBlockedUrl(allowed), false, `${allowed} debe permitirse`);
  }
});

test('UserUrlProvider está deshabilitado por defecto', async () => {
  await withUserUrlFlag(undefined, async () => {
    const provider = new UserUrlProvider();
    const ctx = makeContext({ inputs: { urls: ['https://empresa.com'] } });

    assert.equal(provider.requiresApiKey, false);
    assert.equal(provider.enabledByDefault, false);
    assert.equal(provider.isConfigured(ctx), false);
    await assert.rejects(provider.collect(ctx), (error: unknown) => {
      assert.ok(error instanceof ResearchProviderError);
      assert.equal(error.providerId, 'user-url');
      assert.match(error.message, /deshabilitado/);
      return true;
    });
  });
});

test('UserUrlProvider habilitado rechaza destinos bloqueados antes de descargar', async () => {
  await withUserUrlFlag('true', async () => {
    const provider = new UserUrlProvider();
    const ctx = makeContext({ inputs: { urls: ['https://empresa.com', 'http://127.0.0.1/admin'] } });

    assert.equal(provider.isConfigured(ctx), true);
    await assert.rejects(provider.collect(ctx), (error: unknown) => {
      assert.ok(error instanceof ResearchProviderError);
      assert.match(error.message, /Destino no permitido/);
      assert.match(error.message, /127\.0\.0\.1/);
      return true;
    });
  });
});

test('UserUrlProvider habilitado con URLs válidas informa que la descarga no existe en Fase 1', async () => {
  await withUserUrlFlag('true', async () => {
    const provider = new UserUrlProvider();
    const ctx = makeContext({ inputs: { urls: ['https://empresa.com/nosotros'] } });

    await assert.rejects(provider.collect(ctx), (error: unknown) => {
      assert.ok(error instanceof ResearchProviderError);
      assert.match(error.message, /Descarga no implementada en Fase 1/);
      return true;
    });
  });
});

// ---------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------

test('el registro por defecto deja fuera los proveedores externos no habilitados', async () => {
  await withUserUrlFlag(undefined, async () => {
    const ctx = makeContext({ inputs: { notes: 'Notas de campo.' } });
    const registry = createDefaultResearchRegistry(ctx);

    assert.deepEqual(
      registry.enabled().map((provider) => provider.id).sort(),
      ['manual', 'mock'],
    );
    assert.equal(registry.get('user-url')?.isConfigured(ctx), false);

    const { selected, unknown } = registry.select(['manual', 'user-url', 'no-existe']);
    assert.deepEqual(selected.map((provider) => provider.id), ['manual']);
    assert.deepEqual(unknown, ['user-url', 'no-existe']);
  });
});

test('sin selección explícita el registro usa solo los proveedores configurados', async () => {
  await withUserUrlFlag('true', async () => {
    const ctx = makeContext({ inputs: { csv: CSV, urls: ['https://empresa.com'] } });
    const registry = createDefaultResearchRegistry(ctx);

    const { selected, unknown } = registry.select(undefined);
    assert.deepEqual(selected.map((provider) => provider.id).sort(), ['csv', 'mock', 'user-url']);
    assert.deepEqual(unknown, []);
  });
});
