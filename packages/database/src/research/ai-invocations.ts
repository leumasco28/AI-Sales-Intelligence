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

export interface InvocationUsage {
  outputJson: unknown;
  tokensInput: number | null;
  tokensOutput: number | null;
  /** true si la respuesta se recuperó de la caché (no es una llamada real al modelo). */
  cached: boolean;
}

/**
 * Busca una invocación previa de la MISMA organización con el mismo hash de entrada.
 * Devuelve `cached: true` para que el llamador sepa que no hubo llamada real al modelo
 * y no vuelva a contabilizar tokens.
 */
export async function findCachedInvocation(
  tx: ResearchTx,
  organizationId: string,
  inputHash: string,
  researchRunId: string | null = null,
): Promise<InvocationUsage | null> {
  const cached = await tx.aiInvocation.findUnique({
    where: { organizationId_inputHash: { organizationId, inputHash } },
    select: { outputJson: true, tokensInput: true, tokensOutput: true, status: true },
  });
  if (!cached || cached.status === 'FAILED' || cached.outputJson === null) return null;

  // Si la invocación original pertenece a otra ejecución, se registra el reuso en esta
  // ejecución sin volver a contar tokens.
  if (researchRunId) {
    const already = await tx.aiInvocation.findFirst({
      where: { organizationId, researchRunId, inputHash },
      select: { id: true },
    });
    if (!already) {
      await tx.aiInvocation.create({
        data: {
          organizationId,
          researchRunId,
          provider: 'cache',
          model: 'cache',
          purpose: 'RESEARCH_EXTRACTION',
          inputHash,
          outputJson: cached.outputJson as object,
          status: 'CACHED',
          tokensInput: null,
          tokensOutput: null,
          durationMs: 0,
        },
      });
    }
  }

  return {
    outputJson: cached.outputJson,
    tokensInput: cached.tokensInput,
    tokensOutput: cached.tokensOutput,
    cached: true,
  };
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
): Promise<{ calls: number; cachedCalls: number; tokensInput: number | null; tokensOutput: number | null }> {
  // Solo las llamadas REALES cuentan tokens; las recuperadas de caché se informan aparte.
  const rows = await tx.aiInvocation.findMany({
    where: { researchRunId, status: { in: ['SUCCEEDED', 'CACHED'] } },
    select: { tokensInput: true, tokensOutput: true, status: true },
  });
  const real = rows.filter((row) => row.status === 'SUCCEEDED');

  // Si ningún proveedor reportó tokens, el valor es DESCONOCIDO (null), no cero.
  const sumOrNull = (values: Array<number | null>): number | null => {
    const known = values.filter((value): value is number => value !== null);
    return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
  };

  return {
    calls: real.length,
    cachedCalls: rows.filter((row) => row.status === 'CACHED').length,
    tokensInput: sumOrNull(real.map((row) => row.tokensInput)),
    tokensOutput: sumOrNull(real.map((row) => row.tokensOutput)),
  };
}
