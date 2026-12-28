import { normalizeDomain } from '@ai-sales/shared';
import { DiscoveryProviderError, type NormalizedCompany, type SearchProvider } from './types.js';

interface HttpSearchResult {
  title?: string;
  url?: string;
  link?: string;
  snippet?: string;
  description?: string;
}

/**
 * Proveedor de búsqueda web vía HTTP.
 * OPCIONAL y deshabilitado por defecto: solo se instancia cuando el usuario
 * configura explícitamente endpoint y clave.
 */
export class HttpSearchProvider implements SearchProvider {
  readonly id = 'http-search';
  readonly requiresApiKey = true;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey?: string,
  ) {}

  isConfigured(): boolean {
    return this.baseUrl.trim().length > 0;
  }

  async discover(query: {
    keywords?: string[];
    industries?: string[];
    locations?: Array<{ country: string; city?: string }>;
    limit: number;
  }): Promise<NormalizedCompany[]> {
    if (!this.isConfigured()) {
      throw new DiscoveryProviderError('El proveedor de búsqueda no está configurado', this.id);
    }

    const url = new URL(this.baseUrl);
    url.searchParams.set('q', [...(query.keywords ?? []), ...(query.industries ?? [])].join(' ') || 'empresas');
    url.searchParams.set('limit', String(query.limit));

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;

    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new DiscoveryProviderError(`La búsqueda respondió ${response.status}`, this.id);
    }

    const payload = (await response.json()) as { results?: HttpSearchResult[] } | HttpSearchResult[];
    const items = Array.isArray(payload) ? payload : (payload.results ?? []);
    const retrievedAt = new Date().toISOString();

    return items.slice(0, query.limit).map((item) => {
      const sourceUrl = item.url ?? item.link ?? null;
      const domain = normalizeDomain(sourceUrl);
      return {
        companyName: (item.title ?? domain ?? 'Empresa sin nombre').trim(),
        domain,
        website: domain ? `https://${domain}` : null,
        industry: query.industries?.[0] ?? null,
        city: query.locations?.[0]?.city ?? null,
        country: query.locations?.[0]?.country ?? null,
        description: item.snippet ?? item.description ?? null,
        sourceUrl,
        retrievedAt,
        providerId: this.id,
        confidence: 0.5,
        metadata: { origin: 'http_search' },
      } satisfies NormalizedCompany;
    });
  }
}
