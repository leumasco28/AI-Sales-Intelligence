import { normalizeDomain } from '@ai-sales/shared';
import { discoveryCsvRowSchema } from './csv-row.js';
import { parseCsv } from './csv.js';
import type { CSVImportProvider, DiscoveryQuery, NormalizedCompany } from './types.js';

/**
 * Proveedor de importación CSV: el camino de discovery que siempre funciona sin costo.
 * Los datos se normalizan igual que los de cualquier otro proveedor.
 */
export class CsvDiscoveryProvider implements CSVImportProvider {
  readonly id = 'csv';
  readonly requiresApiKey = false;

  constructor(private readonly csvText: string) {}

  isConfigured(): boolean {
    return this.csvText.trim().length > 0;
  }

  async discover(query: DiscoveryQuery): Promise<NormalizedCompany[]> {
    const retrievedAt = new Date().toISOString();
    const results: NormalizedCompany[] = [];

    for (const raw of parseCsv(this.csvText)) {
      const parsed = discoveryCsvRowSchema.safeParse(raw);
      if (!parsed.success) continue; // Las filas inválidas se omiten y se cuentan en la API.

      const row = parsed.data;
      const domain = normalizeDomain(row.domain ?? row.website ?? null);

      results.push({
        companyName: row.company_name,
        domain,
        website: row.website || (domain ? `https://${domain}` : null),
        industry: row.industry || null,
        city: row.city || null,
        country: row.country || null,
        description: row.description || null,
        sourceUrl: row.source_url || null,
        retrievedAt,
        providerId: this.id,
        confidence: 1,
        metadata: { origin: 'csv_import' },
      });

      if (results.length >= query.limit) break;
    }

    return results;
  }
}
