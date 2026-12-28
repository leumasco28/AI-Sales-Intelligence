import type { ResearchTx } from './types.js';

/**
 * Registro de invocaciones al modelo: tokens, estado y caché por hash de entrada.
 * La caché SIEMPRE se consulta filtrando por organización: nunca comparte datos
 * entre tenants, aunque el mismo texto produzca el mismo hash.
 */

export interface RecordInvocationInput {
  organizationId: string;
  researchRunId: string | null;
  provider: string;
  model: string;
  purpose: string;
  inputHash: string;
  outputJson: unknown | null;
  status: 'SUCCEEDED' | 'FAILED' | 'CACHED';
  tokensInput: number | null;
  tokensOutput: number | null;
  durationMs: number | null;
  errorMessage: string | null;
}

export async function findCachedInvocation(
  tx: ResearchTx,
  organizationId: string,
  inputHash: string,
): Promise<{ outputJson: unknown; tokensInput: number | null; tokensOutput: number | null } | null> {
  const cached = await tx.aiInvocation.findUnique({
    where: { organizationId_inputHash: { organizationId, inputHash } },
    select: { outputJson: true, tokensInput: true, tokensOutput: true, status: true },
  });
  if (!cached || cached.status === 'FAILED' || cached.outputJson === null) return null;
  return { outputJson: cached.outputJson, tokensInput: cached.tokensInput, tokensOutput: cached.tokensOutput };
}

/**
 * Guarda la invocación. Si ya existe el mismo `(organizationId, inputHash)` se conserva
 * la primera salida válida (la caché no se reescribe con un fallo posterior).
 */
export async function recordInvocation(
  tx: ResearchTx,
  input: RecordInvocationInput,
): Promise<{ id: string; cached: boolean }> {
  const existing = await tx.aiInvocation.findUnique({
    where: { organizationId_inputHash: { organizationId: input.organizationId, inputHash: input.inputHash } },
    select: { id: true },
  });

  if (existing) {
    if (input.status === 'SUCCEEDED' && input.outputJson !== null) {
      await tx.aiInvocation.update({
        where: { id: existing.id },
        data: { status: 'SUCCEEDED', outputJson: input.outputJson as object },
      });
    }
    return { id: existing.id, cached: true };
  }

  const created = await tx.aiInvocation.create({
    data: {
      organizationId: input.organizationId,
      researchRunId: input.researchRunId,
      provider: input.provider,
      model: input.model,
      purpose: input.purpose,
      inputHash: input.inputHash,
      outputJson: (input.outputJson ?? undefined) as object | undefined,
      status: input.status,
      tokensInput: input.tokensInput,
      tokensOutput: input.tokensOutput,
      durationMs: input.durationMs,
      errorMessage: input.errorMessage,
    },
    select: { id: true },
  });
  return { id: created.id, cached: false };
}

/** Totales de consumo de una ejecución (para estadísticas). */
export async function sumInvocationUsage(
  tx: ResearchTx,
  researchRunId: string,
): Promise<{ calls: number; tokensInput: number; tokensOutput: number }> {
  const rows = await tx.aiInvocation.findMany({
    where: { researchRunId, status: { in: ['SUCCEEDED', 'CACHED'] } },
    select: { tokensInput: true, tokensOutput: true },
  });
  return {
    calls: rows.length,
    tokensInput: rows.reduce((total, row) => total + (row.tokensInput ?? 0), 0),
    tokensOutput: rows.reduce((total, row) => total + (row.tokensOutput ?? 0), 0),
  };
}
