import type { ResearchSourceKind } from '@ai-sales/shared';

/**
 * Contratos del pipeline de research: los proveedores producen fuentes
 * normalizadas y el pipeline las persiste sin confiar en su contenido.
 * El contenido de una fuente es externo y no confiable: nunca se interpreta
 * como instrucciones.
 */

/** Fuente de investigación normalizada que devuelven TODOS los proveedores. */
export interface ResearchSourceInput {
  /** Tipo de fuente según los literales compartidos (nunca un enum de Prisma). */
  kind: ResearchSourceKind;
  /** URL de procedencia, solo cuando el proveedor la conoce y es http(s). */
  url: string | null;
  title: string | null;
  /** Texto de la fuente, tratado siempre como dato no confiable. */
  content: string;
  /** Fecha ISO-8601 de obtención. */
  retrievedAt: string;
  providerId: string;
  /** Datos adicionales del proveedor (nunca instrucciones). */
  metadata: Record<string, unknown>;
}

export interface ResearchProspect {
  companyName: string;
  domain: string | null;
  city: string | null;
  country: string | null;
  industry: string | null;
}

export interface ResearchProviderConfig {
  maxSources: number;
  providers: string[];
}

export interface ResearchInputs {
  notes?: string;
  csv?: string;
  urls?: string[];
}

/** Contexto completo de una ejecución de research. */
export interface ResearchContext {
  organizationId: string;
  prospect: ResearchProspect;
  config: ResearchProviderConfig;
  inputs: ResearchInputs;
}

/** Contrato base: todo proveedor de research lo implementa. */
export interface ResearchSourceProvider {
  readonly id: string;
  readonly requiresApiKey: boolean;
  readonly enabledByDefault: boolean;
  isConfigured(ctx: ResearchContext): boolean;
  collect(ctx: ResearchContext): Promise<ResearchSourceInput[]>;
}

/** Error de proveedor de research sin filtrar credenciales ni URLs con userinfo. */
export class ResearchProviderError extends Error {
  constructor(
    message: string,
    public readonly providerId: string,
  ) {
    super(message);
    this.name = 'ResearchProviderError';
  }
}
