import { CsvResearchProvider } from './csv-provider.js';
import { ManualNotesProvider } from './manual-provider.js';
import { MockResearchProvider } from './mock-provider.js';
import type { ResearchContext, ResearchSourceProvider } from './types.js';
import { UserUrlProvider } from './user-url-provider.js';

/**
 * Registro de proveedores de research para UN contexto de ejecución.
 * `enabled()` consulta la configuración de cada proveedor contra ese contexto;
 * los externos (user-url) quedan fuera mientras no estén habilitados.
 */
export class ResearchProviderRegistry {
  private readonly providers = new Map<string, ResearchSourceProvider>();

  constructor(private readonly context: ResearchContext) {}

  register(provider: ResearchSourceProvider): this {
    this.providers.set(provider.id, provider);
    return this;
  }

  get(id: string): ResearchSourceProvider | undefined {
    return this.providers.get(id);
  }

  /** Proveedores utilizables: registrados y configurados para el contexto. */
  enabled(): ResearchSourceProvider[] {
    return [...this.providers.values()].filter((provider) => provider.isConfigured(this.context));
  }

  /**
   * Resuelve la selección solicitada; los ids desconocidos o no habilitados
   * se reportan en `unknown` (mismo patrón que discovery).
   */
  select(requestedIds: string[] | undefined): {
    selected: ResearchSourceProvider[];
    unknown: string[];
  } {
    const available = this.enabled();
    if (!requestedIds || requestedIds.length === 0) {
      return { selected: available, unknown: [] };
    }

    const selected: ResearchSourceProvider[] = [];
    const unknown: string[] = [];
    for (const id of requestedIds) {
      const provider = available.find((candidate) => candidate.id === id);
      if (provider) selected.push(provider);
      else unknown.push(id);
    }
    return { selected, unknown };
  }
}

/** Registro por defecto: manual, csv, mock y user-url (este último deshabilitado por defecto). */
export function createDefaultResearchRegistry(context: ResearchContext): ResearchProviderRegistry {
  return new ResearchProviderRegistry(context)
    .register(new ManualNotesProvider())
    .register(new CsvResearchProvider())
    .register(new MockResearchProvider())
    .register(new UserUrlProvider());
}
