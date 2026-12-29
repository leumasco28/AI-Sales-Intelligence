import { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { useBusinessContext } from '../hooks/useBusinessContext';
import { usePolling } from '../hooks/usePolling';
import { compareAssessments } from '../lib/compareAssessments';
import { request } from '../services/api';
import { researchApi, type AssessmentItem, type ResearchFindingItem, type ResearchRunSummary } from '../services/research';import { OrgRequired } from '../components/OrgRequired';
import { LoadingState, ErrorState, EmptyState } from '../components/States';
import { formatDateTime } from '../lib/format';
import type { Prospect } from '../types';

/** Etiqueta de clasificación de un hallazgo: nunca se mezclan hecho, interpretación e hipótesis. */
const KIND_STYLES: Record<string, { label: string; className: string }> = {
  SOURCE_REPORTED: { label: 'Reportado por la fuente', className: 'bg-sky-100 text-sky-800' },
  AI_INTERPRETATION: { label: 'Interpretación de IA', className: 'bg-violet-100 text-violet-800' },
  HYPOTHESIS: { label: 'Hipótesis', className: 'bg-amber-100 text-amber-800' },
  MISSING: { label: 'Información faltante', className: 'bg-slate-200 text-slate-700' },
  VERIFIED_FACT: { label: 'Verificado por persona', className: 'bg-emerald-100 text-emerald-800' },
};

function KindBadge({ kind }: { kind: string }): JSX.Element {
  const style = KIND_STYLES[kind] ?? { label: kind, className: 'bg-slate-100 text-slate-700' };
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style.className}`}>{style.label}</span>;
}

function ResearchPanel({ organizationId, prospectId }: { organizationId: string; prospectId: string }): JSX.Element {
  const runs = useAsyncData(() => researchApi.listProspectRuns(organizationId, prospectId), [organizationId, prospectId]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeRun = selectedRunId ?? runs.data?.items[0]?.id ?? null;
  const activeRunData = runs.data?.items.find((item) => item.id === activeRun) ?? null;
  // Un estado no terminal significa que el worker aún puede cambiar el resultado.
  const isActive = activeRunData !== null && ['PENDING', 'RUNNING'].includes(activeRunData.status);

  const findings = useAsyncData(
    () => (activeRun ? researchApi.listFindings(organizationId, activeRun) : Promise.resolve(null)),
    [organizationId, activeRun, activeRunData?.status],
  );
  const report = useAsyncData(
    () => (activeRun ? researchApi.getReport(organizationId, activeRun).catch(() => null) : Promise.resolve(null)),
    [organizationId, activeRun, activeRunData?.status],
  );

  // Mientras la ejecución está activa se refresca la lista (y con ella el estado real).
  usePolling(() => runs.reload(), 3000, isActive);

  const start = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const created = await researchApi.createRun(organizationId, prospectId, {
        providers: ['manual'],
        notes: 'Investigación iniciada desde la interfaz con notas del prospecto.',
        idempotencyKey: crypto.randomUUID(),
      });
      setSelectedRunId(created.id);
      runs.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    } finally {
      setBusy(false);
    }
  };

  const review = async (finding: ResearchFindingItem, decision: 'ACCEPTED' | 'REJECTED'): Promise<void> => {
    setError(null);
    try {
      await researchApi.reviewFinding(organizationId, finding.id, { decision, note: 'Revisado desde la interfaz' });
      findings.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    }
  };

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">Investigación empresarial</h2>
        <button type="button" className="btn-primary" onClick={() => void start()} disabled={busy}>
          {busy ? 'Solicitando…' : 'Nueva investigación'}
        </button>
      </div>

      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      {runs.loading && <LoadingState />}
      {runs.error && <ErrorState message={runs.error} onRetry={runs.reload} />}
      {runs.data && runs.data.items.length === 0 && (
        <EmptyState title="Sin investigaciones" description="Cree una para analizar este prospecto." />
      )}

      {runs.data && runs.data.items.length > 0 && (
        <div className="space-y-2">
          {runs.data.items.map((run: ResearchRunSummary) => (
            <button
              key={run.id}
              type="button"
              onClick={() => setSelectedRunId(run.id)}
              className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${
                run.id === activeRun ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className="font-medium text-slate-800">{run.status}</span>
              <span className="text-xs text-slate-500">
                {formatDateTime(run.createdAt)} · {run.sourcesCount} fuentes · {run.findingsCount} hallazgos · {run.missingCount} faltantes
              </span>
            </button>
          ))}
        </div>
      )}

      {activeRun && (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <h3 className="text-sm font-semibold text-slate-800">Hallazgos de la ejecución</h3>
          {findings.loading && <LoadingState />}
          {findings.error && <ErrorState message={findings.error} onRetry={findings.reload} />}
          {findings.data && findings.data.items.length === 0 && (
            <EmptyState title="Sin hallazgos" description="La ejecución no ha producido hallazgos todavía." />
          )}

          <ul className="divide-y divide-slate-100">
            {findings.data?.items.map((finding) => (
              <li key={finding.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <KindBadge kind={finding.kind} />
                  <span className="text-xs text-slate-500">
                    confianza {finding.confidence.toFixed(2)} · revisión {finding.reviewStatus} · verificación {finding.verificationStatus}
                  </span>
                </div>
                <p className="text-sm text-slate-800">{finding.claim}</p>
                {finding.evidenceQuote && (
                  <blockquote className="border-l-2 border-slate-300 pl-3 text-xs italic text-slate-600">
                    “{finding.evidenceQuote}”
                    {finding.source && <span className="not-italic"> — {finding.source.url}</span>}
                  </blockquote>
                )}
                {finding.reviewStatus === 'PENDING' && (
                  <div className="flex gap-2">
                    <button type="button" className="btn-secondary" onClick={() => void review(finding, 'ACCEPTED')}>
                      Aceptar
                    </button>
                    <button type="button" className="btn-secondary" onClick={() => void review(finding, 'REJECTED')}>
                      Descartar
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>

          {report.data?.summary && (
            <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              <p className="font-medium text-slate-800">Informe</p>
              <p className="mt-1">{report.data.summary}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function AssessmentsPanel(
  { organizationId, prospectId, businessId, assessments }:
  { organizationId: string; prospectId: string; businessId: string; assessments: { data: { items: AssessmentItem[] } | null; loading: boolean; error: string | null; reload: () => void } },
): JSX.Element {
  const rubrics = useAsyncData(() => researchApi.listRubrics(organizationId, businessId), [organizationId, businessId]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const mine = assessments.data?.items.filter((item) => item.businessProfileId === businessId) ?? [];
  const others = assessments.data?.items.filter((item) => item.businessProfileId !== businessId) ?? [];
  const rubric = rubrics.data?.items.find((item) => item.active) ?? rubrics.data?.items[0];

  const request_ = async (): Promise<void> => {
    if (!rubric) {
      setError('Este negocio no tiene rúbrica activa. Crea una primero.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await researchApi.createAssessment(organizationId, prospectId, {
        businessProfileId: businessId,
        proposal: {
          criteria: rubric.criteria.map((criterion) => ({
            criterionKey: criterion.key,
            score: null,
            justification: 'Sin información suficiente en las fuentes disponibles.',
            evidenceIds: [],
          })),
          rationale: 'Evaluación solicitada desde la interfaz sin datos suficientes para puntuar.',
          missingInfo: ['Falta información del prospecto para puntuar los criterios'],
          recommendedProductIds: [],
          confidence: null,
        },
      });
      assessments.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    } finally {
      setBusy(false);
    }
  };

  const review = async (assessment: AssessmentItem, decision: 'APPROVED' | 'REJECTED'): Promise<void> => {
    setError(null);
    try {
      await researchApi.reviewAssessment(organizationId, assessment.id, { decision });
      assessments.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    }
  };

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">Evaluaciones comerciales del negocio</h2>
        <button type="button" className="btn-primary" onClick={() => void request_()} disabled={busy}>
          {busy ? 'Evaluando…' : 'Solicitar evaluación'}
        </button>
      </div>

      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
        Las evaluaciones son recomendaciones asistidas por IA, no hechos verificados. Requieren aprobación humana.
      </p>

      {rubric && (
        <p className="text-xs text-slate-500">
          Rúbrica activa: {rubric.name} (v{rubric.version}) · {rubric.criteria.length} criterios
        </p>
      )}
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      {assessments.loading && <LoadingState />}
      {assessments.error && <ErrorState message={assessments.error} onRetry={assessments.reload} />}
      {assessments.data && mine.length === 0 && (
        <EmptyState title="Sin evaluaciones para este negocio" description="Solicite una evaluación para este prospecto." />
      )}

      <ul className="divide-y divide-slate-100">
        {mine.map((assessment) => (
          <li key={assessment.id} className="space-y-3 py-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className={`font-medium ${assessment.score === null ? 'text-amber-700' : 'text-slate-800'}`}>
                {assessment.score === null ? 'Sin puntuación (datos insuficientes)' : `${assessment.score}/100`}
              </span>
              <span className="text-xs text-slate-500">
                {assessment.fitLevel ?? 'UNKNOWN'} · rúbrica v{assessment.rubricVersion} · {assessment.status}
                {assessment.researchRunId ? ` · investigación ${assessment.researchRunId.slice(0, 8)}` : ' · sin investigación vinculada'}
              </span>
            </div>

            {assessment.score === null && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Evaluación incompleta: falta información imprescindible. No se muestra una puntuación que aparente certeza.
              </p>
            )}

            {assessment.rationale && <p className="text-sm text-slate-600">{assessment.rationale}</p>}

            {assessment.criteria && assessment.criteria.length > 0 && (
              <details className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer text-xs font-medium text-slate-700">
                  Criterios y evidencias ({assessment.criteria.length})
                </summary>
                <ul className="mt-2 space-y-2">
                  {assessment.criteria.map((criterion) => (
                    <li key={criterion.key} className="text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-800">{criterion.name}</span>
                        <span className="text-slate-500">peso {criterion.weight}</span>
                        <span className={criterion.score === null ? 'text-amber-700' : 'text-slate-700'}>
                          {criterion.score === null ? 'sin datos' : `${criterion.score}/5`}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-600">{criterion.justification}</p>
                      {criterion.evidenceIds.length > 0 ? (
                        <p className="mt-0.5 text-slate-500">Evidencias: {criterion.evidenceIds.join(', ')}</p>
                      ) : (
                        <p className="mt-0.5 text-amber-700">Sin evidencia asociada a este criterio</p>
                      )}
                      {criterion.uncertainty && <p className="mt-0.5 italic text-slate-500">Incertidumbre: {criterion.uncertainty}</p>}
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {assessment.missingInfo && assessment.missingInfo.length > 0 && (
              <p className="text-xs text-amber-700">Información faltante: {assessment.missingInfo.join(' · ')}</p>
            )}

            {assessment.status === 'COMPLETED' && (
              <div className="flex gap-2">
                <button type="button" className="btn-secondary" onClick={() => void review(assessment, 'APPROVED')}>
                  Aprobar
                </button>
                <button type="button" className="btn-secondary" onClick={() => void review(assessment, 'REJECTED')}>
                  Rechazar
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {others.length > 0 && (
        <p className="text-xs text-slate-500">
          Hay {others.length} evaluación(es) de otros negocios para este mismo prospecto.
        </p>
      )}
    </section>
  );
}

function ResearchContent({ organizationId }: { organizationId: string }): JSX.Element {
  const prospects = useAsyncData(() => request<import('../types').Paginated<Prospect>>(`/organizations/${organizationId}/prospects`), [organizationId]);
  const { businesses, activeBusinessId, selectBusiness } = useBusinessContext(organizationId);
  const [prospectId, setProspectId] = useState<string | null>(null);

  const selectedProspect = prospectId ?? prospects.data?.items[0]?.id ?? null;
  // Se cargan una vez y las comparten el panel del negocio y la comparación.
  const allAssessments = useAsyncData(
    () => (selectedProspect ? researchApi.listAssessments(organizationId, selectedProspect) : Promise.resolve({ items: [] as AssessmentItem[] })),
    [organizationId, selectedProspect],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Investigación y evaluaciones</h1>
          <p className="text-sm text-slate-500">
            Una investigación se reutiliza; cada negocio tiene su evaluación independiente.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="prospect-selector" className="text-sm font-medium text-slate-600">
            Prospecto
          </label>
          <select
            id="prospect-selector"
            className="input max-w-xs"
            value={selectedProspect ?? ''}
            onChange={(event) => setProspectId(event.target.value)}
          >
            {prospects.data?.items.map((prospect) => (
              <option key={prospect.id} value={prospect.id}>
                {prospect.companyName}
              </option>
            ))}
          </select>
          <label htmlFor="business-selector-research" className="text-sm font-medium text-slate-600">
            Negocio
          </label>
          <select
            id="business-selector-research"
            className="input max-w-xs"
            value={activeBusinessId ?? ''}
            onChange={(event) => selectBusiness(event.target.value || null)}
          >
            {businesses.map((business) => (
              <option key={business.id} value={business.id}>
                {business.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {prospects.loading && <LoadingState />}
      {prospects.error && <ErrorState message={prospects.error} onRetry={prospects.reload} />}
      {prospects.data && prospects.data.items.length === 0 && (
        <EmptyState title="No hay prospectos" description="Cree un prospecto antes de investigarlo." />
      )}

      {selectedProspect && (
        <div className="grid gap-6 xl:grid-cols-2">
          <ResearchPanel organizationId={organizationId} prospectId={selectedProspect} />
          <div className="space-y-6">
            {activeBusinessId ? (
              <>
                <AssessmentsPanel organizationId={organizationId} prospectId={selectedProspect} businessId={activeBusinessId} assessments={allAssessments} />
                <ComparisonPanel assessments={allAssessments.data?.items ?? []} />
              </>
            ) : (
              <EmptyState title="Sin negocio seleccionado" description="Cree o elija un perfil de negocio." />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ComparisonPanel({ assessments }: { assessments: AssessmentItem[] }): JSX.Element {
  const [beforeId, setBeforeId] = useState<string>('');
  const [afterId, setAfterId] = useState<string>('');

  const before = assessments.find((item) => item.id === beforeId) ?? null;
  const after = assessments.find((item) => item.id === afterId) ?? null;
  const comparison = before && after ? compareAssessments(before, after) : null;

  const label = (item: AssessmentItem) =>
    `${item.businessProfile.name} · v${item.rubricVersion} · ${item.score === null ? 'sin puntuación' : `${item.score}/100`} · ${new Date(item.createdAt).toLocaleString('es-CO')}`;

  return (
    <section className="card space-y-4">
      <h2 className="text-lg font-semibold text-slate-900">Comparar evaluaciones</h2>
      <p className="text-xs text-slate-500">
        Se comparan dos evaluaciones del mismo prospecto. Si cambian la rúbrica o el negocio se advierte antes de
        interpretar las diferencias.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="compare-before" className="label">Evaluación anterior</label>
          <select id="compare-before" className="input" value={beforeId} onChange={(event) => setBeforeId(event.target.value)}>
            <option value="">Seleccione…</option>
            {assessments.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="compare-after" className="label">Evaluación nueva</label>
          <select id="compare-after" className="input" value={afterId} onChange={(event) => setAfterId(event.target.value)}>
            <option value="">Seleccione…</option>
            {assessments.map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}
          </select>
        </div>
      </div>

      {comparison && (
        <div className="space-y-3">
          {comparison.warnings.map((warning) => (
            <p key={warning} className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{warning}</p>
          ))}

          <div className="flex flex-wrap gap-4 text-sm">
            <span>Puntuación: {comparison.scoreBefore ?? 'desconocida'} → {comparison.scoreAfter ?? 'desconocida'}</span>
            <span className={comparison.comparable ? 'text-slate-700' : 'text-amber-700'}>
              Diferencia: {comparison.scoreDelta === null ? 'no calculable' : `${comparison.scoreDelta > 0 ? '+' : ''}${comparison.scoreDelta}`}
            </span>
            <span className="text-slate-500">
              Rúbrica v{comparison.rubricBefore.version} → v{comparison.rubricAfter.version}
            </span>
          </div>

          <p className="text-xs text-slate-600">
            {comparison.summary.added} nuevos · {comparison.summary.modified} modificados · {comparison.summary.corrected} corregidos ·{' '}
            {comparison.summary.missing} sin datos · {comparison.summary.removed} retirados · {comparison.summary.unchanged} iguales
          </p>

          <table className="min-w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1 pr-3">Criterio</th>
                <th className="py-1 pr-3">Cambio</th>
                <th className="py-1 pr-3">Antes</th>
                <th className="py-1 pr-3">Ahora</th>
                <th className="py-1">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {comparison.criteria.map((criterion) => (
                <tr key={criterion.key}>
                  <td className="py-1 pr-3 text-slate-800">{criterion.name}</td>
                  <td className="py-1 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 ${
                        {
                          NEW: 'bg-sky-100 text-sky-800',
                          MODIFIED: 'bg-violet-100 text-violet-800',
                          CORRECTED: 'bg-emerald-100 text-emerald-800',
                          REMOVED: 'bg-rose-100 text-rose-800',
                          MISSING_DATA: 'bg-amber-100 text-amber-800',
                          UNCHANGED: 'bg-slate-100 text-slate-600',
                        }[criterion.change]
                      }`}
                    >
                      {criterion.change}
                    </span>
                  </td>
                  <td className="py-1 pr-3 text-slate-600">{criterion.beforeScore ?? 'sin datos'}</td>
                  <td className="py-1 pr-3 text-slate-600">{criterion.afterScore ?? 'sin datos'}</td>
                  <td className="py-1 text-slate-500">{criterion.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ResearchPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <ResearchContent organizationId={activeOrganizationId} />;
}
