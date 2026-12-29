import type { PrismaClient } from '@prisma/client';

/**
 * Tipos del dominio de investigación.
 * Las dependencias se tipan con un contrato mínimo (no con Fastify ni con PrismaClient
 * completo) para poder probar los servicios con dobles y con PostgreSQL embebido.
 */

export type ResearchDb = Pick<
  PrismaClient,
  | 'activity'
  | 'businessAssessmentRubric'
  | 'businessProfile'
  | 'campaign'
  | 'campaignProspect'
  | 'prospect'
  | 'prospectBusinessAssessment'
  | 'product'
  | 'source'
  | 'researchRun'
  | 'researchFinding'
  | 'researchFindingCorrection'
  | 'researchFindingEvidence'
  | 'researchReport'
  | 'aiInvocation'
  | '$transaction'
>;

/** Cliente dentro de una transacción (subconjunto de ResearchDb sin `$transaction`). */
export type ResearchTx = Omit<ResearchDb, '$transaction'>;

/**
 * Fuente normalizada tal como la entrega un proveedor.
 * Estructuralmente compatible con `ResearchSourceInput` de @ai-sales/integrations,
 * sin crear dependencia entre paquetes.
 */
export interface ResearchSourceLike {
  kind: string;
  url: string | null;
  title: string | null;
  content: string;
  retrievedAt: string;
  providerId: string;
  metadata: Record<string, unknown>;
}

/** Hallazgo validado que produce la IA (o una importación). */
export interface ExtractionFindingLike {
  category: string;
  claim: string;
  kind: 'SOURCE_REPORTED' | 'AI_INTERPRETATION' | 'MISSING' | 'HYPOTHESIS';
  confidence: number;
  sourceIndex: number | null;
  evidenceQuote: string | null;
  rationale?: string | null;
}

export interface ExtractionResultLike {
  summary: string;
  fitAssessment: { level: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN'; rationale: string };
  findings: ExtractionFindingLike[];
  missing: string[];
}

export interface PersistExtractionInput {
  organizationId: string;
  researchRunId: string;
  prospectId: string;
  /** sourceId real por índice de fuente enviada al modelo. */
  sourceIdByIndex: ReadonlyMap<number, string>;
  output: ExtractionResultLike;
  contentHashByIndex?: ReadonlyMap<number, string>;
}

export interface PersistExtractionResult {
  created: number;
  duplicates: number;
  evidenceAdded: number;
  missing: number;
}

export interface SourceUpsertResult {
  source: { id: string; sourceKey: string };
  created: boolean;
}

export interface CorrectionChanges {
  field: string;
  previousValue: unknown;
  newValue: unknown;
}

export interface RunComparison {
  added: string[];
  changed: string[];
  corrected: string[];
  removed: string[];
  unchanged: number;
}
