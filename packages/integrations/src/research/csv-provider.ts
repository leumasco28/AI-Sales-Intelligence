import { discoveryCsvRowSchema, type DiscoveryCsvRow } from '../discovery/csv-row.js';
import { parseCsv } from '../discovery/csv.js';
import {
  ResearchProviderError,
  type ResearchContext,
  type ResearchSourceInput,
  type ResearchSourceProvider,
} from './types.js';
import { isHttpUrl } from './url.js';

/**
 * Importación de empresas desde CSV como fuentes de research.
 * Reutiliza el parser RFC 4180 y el esquema de fila de discovery: el CSV es
 * contenido externo no confiable y aquí solo se convierte en texto, nunca se ejecuta.
 */
export class CsvResearchProvider implements ResearchSourceProvider {
  readonly id = 'csv';
  readonly requiresApiKey = false;
  readonly enabledByDefault = true;

  private omitted = 0;

  /** Filas inválidas omitidas en la última llamada a collect(). */
  get omittedRows(): number {
    return this.omitted;
  }

  isConfigured(ctx: ResearchContext): boolean {
    return (ctx.inputs.csv ?? '').trim().length > 0;
  }

  async collect(ctx: ResearchContext): Promise<ResearchSourceInput[]> {
    this.omitted = 0;
    if (!this.isConfigured(ctx)) {
      throw new ResearchProviderError('El proveedor csv requiere el contenido CSV', this.id);
    }

    const retrievedAt = new Date().toISOString();
    const maxSources = Math.max(0, ctx.config.maxSources);
    const sources: ResearchSourceInput[] = [];

    parseCsv(ctx.inputs.csv ?? '').forEach((raw, rowIndex) => {
      const parsed = discoveryCsvRowSchema.safeParse(raw);
      if (!parsed.success) {
        this.omitted += 1;
        return;
      }
      if (sources.length >= maxSources) return;

      const row = parsed.data;
      sources.push({
        kind: 'CSV_IMPORT',
        url: firstHttpUrl(row.source_url, row.website),
        title: row.company_name,
        content: buildContent(row),
        retrievedAt,
        providerId: this.id,
        metadata: {
          origin: 'csv_import',
          rowIndex,
          domain: nullIfEmpty(row.domain),
          website: nullIfEmpty(row.website),
        },
      });
    });

    return sources;
  }
}

function firstHttpUrl(...candidates: Array<string | undefined>): string | null {
  for (const candidate of candidates) {
    if (candidate && isHttpUrl(candidate)) return candidate;
  }
  return null;
}

function nullIfEmpty(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  return text.length > 0 ? text : null;
}

/** Texto plano con los campos de la fila: nunca se interpreta ni se ejecuta. */
function buildContent(row: DiscoveryCsvRow): string {
  const lines: string[] = [];
  const add = (label: string, value: string | undefined): void => {
    const text = value?.trim() ?? '';
    if (text.length > 0) lines.push(`${label}: ${text}`);
  };

  add('Empresa', row.company_name);
  add('Dominio', row.domain);
  add('Sitio web', row.website);
  add('Industria', row.industry);
  add('Ciudad', row.city);
  add('País', row.country);
  add('Descripción', row.description);
  add('Fuente', row.source_url);
  return lines.join('\n');
}
