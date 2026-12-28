import { useState } from 'react';
import { useAsyncData } from '../../hooks/useAsyncData';
import { discoveryService } from '../../services/discovery';
import { Feedback } from '../../components/Feedback';
import { EmptyState, LoadingState } from '../../components/States';
import { Pagination } from '../../components/Pagination';
import { StatusChip } from '../../components/StatusChip';
import {
  REVIEW_STATUS_LABELS,
  formatDateTime,
  possibleDuplicateFromNote,
} from '../../lib/format';
import type { DiscoveryRun } from '../../types';

/**
 * Pestaña de resultados: empresas encontradas por una ejecución concreta.
 * Son CANDIDATOS pendientes de revisión, no prospectos aceptados.
 */
export function DiscoveryResultsTab({
  organizationId,
  campaignId,
}: {
  organizationId: string;
  campaignId: string;
}): JSX.Element {
  const [runId, setRunId] = useState<string>('');
  const [page, setPage] = useState(1);

  const runs = useAsyncData(
    () => discoveryService.listRuns(organizationId, campaignId, 1, 50),
    [organizationId, campaignId],
  );

  const effectiveRunId = runId || runs.data?.items[0]?.id || '';
  const results = useAsyncData(
    () =>
      effectiveRunId
        ? discoveryService.getRunResults(organizationId, effectiveRunId, page, 20)
        : Promise.resolve(null),
    [organizationId, effectiveRunId, page],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="results-run" className="label">
            Ejecución
          </label>
          <select
            id="results-run"
            className="input min-w-72"
            value={effectiveRunId}
            onChange={(event) => {
              setRunId(event.target.value);
              setPage(1);
            }}
          >
            {runs.data?.items.length === 0 && <option value="">Sin ejecuciones</option>}
            {runs.data?.items.map((run) => (
              <option key={run.id} value={run.id}>
                {formatDateTime(run.createdAt)} · {run.status} · {run.id.slice(0, 8)}…
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn-secondary" onClick={results.reload}>
          Actualizar
        </button>
      </div>

      {runs.error && <Feedback variant="error">{runs.error}</Feedback>}
      {results.loading && <LoadingState />}
      {results.error && <Feedback variant="error">{results.error}</Feedback>}

      {results.data && results.data.items.length === 0 && (
        <EmptyState
          title="Sin resultados en esta ejecución"
          description="La ejecución no generó candidatos, o todos fueron duplicados de prospectos existentes."
        />
      )}

      {results.data && results.data.items.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3">Sector</th>
                <th className="px-4 py-3">Ubicación</th>
                <th className="px-4 py-3">Fuente</th>
                <th className="px-4 py-3">Consulta</th>
                <th className="px-4 py-3">Revisión</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {results.data.items.map((item) => (
                <tr key={`${item.campaignId}-${item.prospectId}`} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-800">{item.prospect.companyName}</p>
                    <p className="text-xs text-slate-500">{item.prospect.domain ?? 'Sin dominio'}</p>
                    {possibleDuplicateFromNote(item.reviewNote) && (
                      <span className="badge mt-1 bg-amber-100 text-amber-800">Posible duplicado</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{item.prospect.industry ?? '—'}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {[item.prospect.city, item.prospect.country].filter(Boolean).join(', ') || '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {item.sourceUrl ? (
                      <a
                        className="text-brand-600 underline"
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                      >
                        {new URL(item.sourceUrl, 'https://invalid.local').hostname}
                      </a>
                    ) : (
                      (item.discoveryProvider ?? '—')
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(item.retrievedAt)}</td>
                  <td className="px-4 py-3">
                    <StatusChip status={item.reviewStatus} labels={REVIEW_STATUS_LABELS} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination
            page={results.data.page}
            pageSize={results.data.pageSize}
            total={results.data.total}
            onChange={setPage}
          />
        </div>
      )}
    </div>
  );
}
