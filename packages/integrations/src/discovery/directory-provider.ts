import { normalizeDomain } from '@ai-sales/shared';
import { DiscoveryProviderError, type BusinessDirectoryProvider, type NormalizedCompany } from './types.js';

interface DirectoryEntry {
  name?: string;
  website?: string;
  industry?: string;
  city?: string;
  country?: string;
  description?: string;
  source_url?: string;
}

/**
 * Proveedor de directorios empresariales vía HTTP.
 * OPCIONAL y deshabilitado por defecto: requiere configuración explícita.
 */
export class HttpBusinessDirectoryProvider implements BusinessDirectoryProvider {
  readonly id = 'http-directory';
  readonly requiresApiKey = true;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey?: string,
  ) {}

  isConfigured(): boolean {
    return this.baseUrl.trim().length > 0;
  }

  async discover(query: {
    industries?: string[];
    locations?: Array<{ country: string; city?: string }>;
    limit: number;
  }): Promise<NormalizedCompany[]> {
    if (!this.isConfigured()) {
      throw new DiscoveryProviderError('El directorio no está configurado', this.id);
    }

    const url = new URL(this.baseUrl);
    if (query.industries?.length) url.searchParams.set('industry', query.industries.join(','));
    if (query.locations?.[0]) {
      url.searchParams.set('country', query.locations[0].country);
      if (query.locations[0].city) url.searchParams.set('city', query.locations[0].city);
    }
    url.searchParams.set('limit', String(query.limit));

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;

    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new DiscoveryProviderError(`El directorio respondió ${response.status}`, this.id);
    }

    const payload = (await response.json()) as { companies?: DirectoryEntry[] } | DirectoryEntry[];
    const entries = Array.isArray(payload) ? payload : (payload.companies ?? []);
    const retrievedAt = new Date().toISOString();

    return entries.slice(0, query.limit).map((entry) => {
      const domain = normalizeDomain(entry.website ?? entry.source_url ?? null);
      return {
        companyName: (entry.name ?? domain ?? 'Empresa sin nombre').trim(),
        domain,
        website: entry.website ?? (domain ? `https://${domain}` : null),
        industry: entry.industry ?? null,
        city: entry.city ?? null,
        country: entry.country ?? null,
        description: entry.description ?? null,
        sourceUrl: entry.source_url ?? entry.website ?? null,
        retrievedAt,
        providerId: this.id,
        confidence: 0.7,
        metadata: { origin: 'http_directory' },
      } satisfies NormalizedCompany;
    });
  }
}
