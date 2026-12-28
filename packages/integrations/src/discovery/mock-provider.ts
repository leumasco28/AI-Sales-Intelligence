import type { DiscoveryProvider, DiscoveryQuery, NormalizedCompany } from './types.js';

/**
 * Proveedor simulado y determinista para desarrollo y pruebas: no usa red.
 * Genera como máximo 3 empresas coherentes con la consulta.
 */
export class MockDiscoveryProvider implements DiscoveryProvider {
  readonly id = 'mock';
  readonly requiresApiKey = false;

  constructor(private readonly seedCompanies: NormalizedCompany[] = []) {}

  isConfigured(): boolean {
    return true;
  }

  async discover(query: DiscoveryQuery): Promise<NormalizedCompany[]> {
    const retrievedAt = new Date().toISOString();

    if (this.seedCompanies.length > 0) {
      return this.seedCompanies.slice(0, query.limit);
    }

    const industry = query.industries?.[0] ?? 'servicios';
    const location = query.locations?.[0];
    const count = Math.min(query.limit, 3);

    return Array.from({ length: count }, (_, index) => {
      const slug = `${industry}-demo-${index + 1}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      return {
        companyName: `Empresa ${industry} Demo ${index + 1}`,
        domain: `${slug}.example.com`,
        website: `https://${slug}.example.com`,
        industry,
        city: location?.city ?? null,
        country: location?.country ?? null,
        description: 'Empresa simulada generada por MockDiscoveryProvider.',
        sourceUrl: null,
        retrievedAt,
        providerId: this.id,
        confidence: 0.3,
        metadata: { origin: 'mock', queryKeywords: query.keywords ?? [] },
      } satisfies NormalizedCompany;
    });
  }
}
