import { z } from 'zod';

export const searchResultSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  snippet: z.string().max(2000),
});

export type SearchResult = z.infer<typeof searchResultSchema>;

/**
 * Contrato de búsqueda externa. Sin proveedor configurado se usa `ManualSearchProvider`,
 * de modo que el MVP funciona a costo cero con importación CSV.
 */
export interface SearchProvider {
  readonly id: string;
  readonly requiresApiKey: boolean;
  search(query: string, limit: number): Promise<SearchResult[]>;
}

/** Proveedor deshabilitado: cualquier búsqueda se resuelve de forma explícita como vacía. */
export class ManualSearchProvider implements SearchProvider {
  readonly id = 'manual';
  readonly requiresApiKey = false;

  async search(): Promise<SearchResult[]> {
    return [];
  }
}

export interface SearchProviderConfig {
  provider?: 'manual' | 'http';
  baseUrl?: string;
  apiKey?: string;
}

/** Proveedor HTTP genérico (se configura solo si el usuario aporta endpoint y clave). */
export class HttpSearchProvider implements SearchProvider {
  readonly id = 'http';
  readonly requiresApiKey = true;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  async search(query: string, limit: number): Promise<SearchResult[]> {
    const url = new URL(this.baseUrl);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(limit));

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
    });
    if (!response.ok) {
      throw new Error(`Proveedor de búsqueda respondió ${response.status}`);
    }

    const payload = (await response.json()) as { results?: unknown };
    return z.array(searchResultSchema).parse(payload.results ?? []);
  }
}

export function createSearchProvider(config: SearchProviderConfig = {}): SearchProvider {
  if (config.provider === 'http' && config.baseUrl && config.apiKey) {
    return new HttpSearchProvider(config.baseUrl, config.apiKey);
  }
  return new ManualSearchProvider();
}
