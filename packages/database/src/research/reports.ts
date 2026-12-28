import type { ResearchTx } from './types.js';

/**
 * Informe de investigación: uno por ejecución (`researchRunId` único).
 * Cada ejecución conserva su propio informe: no se sobrescribe el de otra.
 */

export interface UpsertReportInput {
  organizationId: string;
  prospectId: string;
  researchRunId: string;
  summary: string;
  fit: { level: string; rationale: string };
  potentialNeeds: string[];
  uncertainties: string[];
  missingInfo: string[];
  confidence: number | null;
}

export async function upsertResearchReport(
  tx: ResearchTx,
  input: UpsertReportInput,
): Promise<{ id: string; created: boolean }> {
  const existing = await tx.researchReport.findUnique({
    where: { researchRunId: input.researchRunId },
    select: { id: true },
  });

  const data = {
    summary: input.summary,
    findings: { fit: input.fit },
    potentialNeeds: input.potentialNeeds,
    uncertainties: input.uncertainties,
    missingInfo: input.missingInfo,
    confidence: input.confidence,
  };

  if (existing) {
    // Solo se actualiza el informe de ESTA ejecución (verificado por researchRunId).
    const updated = await tx.researchReport.update({
      where: { id: existing.id },
      data,
      select: { id: true },
    });
    return { id: updated.id, created: false };
  }

  const created = await tx.researchReport.create({
    data: {
      ...data,
      organizationId: input.organizationId,
      prospectId: input.prospectId,
      researchRunId: input.researchRunId,
    },
    select: { id: true },
  });
  return { id: created.id, created: true };
}

/** Últimos informes del prospecto, del más reciente al más antiguo (historial). */
export async function listReportsForProspect(
  tx: ResearchTx,
  organizationId: string,
  prospectId: string,
  limit = 20,
): Promise<Array<{ id: string; researchRunId: string | null; summary: string | null; confidence: number | null; createdAt: Date }>> {
  return tx.researchReport.findMany({
    where: { organizationId, prospectId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { id: true, researchRunId: true, summary: true, confidence: true, createdAt: true },
  });
}
