/**
 * Estructura normalizada común que devuelven TODOS los proveedores de discovery,
 * sin importar su origen (búsqueda web, directorio, CSV o mock).
 */
export interface NormalizedCompany {
  companyName: string;
  /** Dominio normalizado (minúsculas, sin protocolo, sin www., sin ruta ni puerto). */
  domain: string | null;
  website: string | null;
  industry: string | null;
  city: string | null;
  country: string | null;
  description: string | null;
  /** URL de procedencia del dato, cuando el proveedor la conoce. */
  sourceUrl: string | null;
  /** Fecha ISO-8601 de obtención del dato. */
  retrievedAt: string;
  providerId: string;
  /** Confianza del proveedor en el dato, de 0 a 1. */
  confidence: number;
  /** Datos adicionales específicos del proveedor (nunca instrucciones). */
  metadata: Record<string, unknown>;
}

export interface DiscoveryLocation {
  country: string;
  city?: string;
}

export interface DiscoveryQuery {
  industries?: string[];
  locations?: DiscoveryLocation[];
  customerProfile?: Record<string, unknown>;
  keywords?: string[];
  limit: number;
}

/** Contrato base: todo proveedor de discovery lo implementa. */
export interface DiscoveryProvider {
  readonly id: string;
  readonly requiresApiKey: boolean;
  isConfigured(): boolean;
  discover(query: DiscoveryQuery): Promise<NormalizedCompany[]>;
}

/** Búsqueda web genérica (opcional; deshabilitada por defecto). */
export interface SearchProvider extends DiscoveryProvider {}

/** Directorios comerciales o registros empresariales (opcional). */
export interface BusinessDirectoryProvider extends DiscoveryProvider {}

/** Importación manual de empresas (CSV): camino sin costo garantizado. */
export interface CSVImportProvider extends DiscoveryProvider {}

/** Error de proveedor de discovery sin filtrar credenciales. */
export class DiscoveryProviderError extends Error {
  constructor(
    message: string,
    public readonly providerId: string,
  ) {
    super(message);
    this.name = 'DiscoveryProviderError';
  }
}
