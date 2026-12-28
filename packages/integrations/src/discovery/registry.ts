import type { DiscoveryProvider } from './types.js';

export interface DiscoverableConfig {
  csvText?: string;
  httpSearch?: { baseUrl: string; apiKey?: string };
  httpDirectory?: { baseUrl: string; apiKey?: string };
}

/**
 * Registro de proveedores de discovery.
 * Solo se registran los proveedores configurados explícitamente; los externos
 * (con clave) permanecen deshabilitados por defecto.
 */
export class DiscoveryProviderRegistry {
  private readonly providers = new Map<string, DiscoveryProvider>();

  register(provider: DiscoveryProvider): this {
    this.providers.set(provider.id, provider);
    return this;
  }

  get(id: string): DiscoveryProvider | undefined {
    return this.providers.get(id);
  }

  /** Proveedores utilizables: registrados y configurados. */
  enabled(): DiscoveryProvider[] {
    return [...this.providers.values()].filter((provider) => provider.isConfigured());
  }

  /** Resuelve la selección solicitada por la campaña; ids desconocidos se reportan. */
  select(requestedIds: string[] | undefined): {
    selected: DiscoveryProvider[];
    unknown: string[];
  } {
    const available = this.enabled();
    if (!requestedIds || requestedIds.length === 0) {
      return { selected: available, unknown: [] };
    }

    const selected: DiscoveryProvider[] = [];
    const unknown: string[] = [];
    for (const id of requestedIds) {
      const provider = available.find((candidate) => candidate.id === id);
      if (provider) selected.push(provider);
      else unknown.push(id);
    }
    return { selected, unknown };
  }
}
