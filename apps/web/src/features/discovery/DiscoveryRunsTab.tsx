import { useState } from 'react';
import { useAsyncData } from '../../hooks/useAsyncData';
import { useActionState, usePolling } from '../../hooks/usePolling';
import { usePermissions } from '../../hooks/usePermissions';
import { discoveryService } from '../../services/discovery';
import { Feedback } from '../../components/Feedback';
import { EmptyState, LoadingState } from '../../components/States';
import { StatusChip } from '../../components/StatusChip';
import {
  DISCOVERY_STATUS_LABELS,
  PROVIDER_LABELS,
  formatDateTime,
  formatDuration,
  isRunActive,
  parseProviderStats,
  summarizeCounts,
} from '../../lib/format';
import { newIdempotencyKey } from '../../lib/query';
import type { DiscoveryRun as DiscoveryRunType } from '../../types';

/**
 * Pestaña de ejecuciones: iniciar, historial, estadísticas, errores por proveedor,
 * cancelación y refresco automático mientras haya ejecuciones activas.
 * Los resultados de Discovery son candidatos, nunca prospectos aceptados.
 */
export function DiscoveryRunsTab({
  organizationId,
  campaignId,
  campaignRunnable,
}: {
  organizationId: string;
  campaignId: string;
  campaignRunnable: boolean;
}): JSX.Element {
  const { canRunDiscovery } = usePermissions();
  const [provider, setProvider] = useState<'mock' | 'csv'>('mock');
  const [csv, setCsv] = useState('');
  const action = useActionState();

  const runs = useAsyncData(
    () => discoveryService.listRuns(organizationId, campaignId, 1, 10),
    [organizationId, campaignId],
  );

  const hasActive = (runs.data?.items ?? []).some((run) => isRunActive(run.status));
  usePolling(runs.reload, 3_000, hasActive);

  const startRun = async (): Promise<void> => {
    await action.run(async () => {
      const run = await discoveryService.createRun(organizationId, campaignId, {
        providers: [provider],
        csv: provider === 'csv' ? csv : undefined,
        idempotencyKey: newIdempotencyKey(),
      });
      runs.reload();
      return `Ejecución ${run.status} creada (${run.id.slice(0, 8)}…).`;
    });
  };

  const cancelRun = async (runId: string): Promise<void> => {
    await action.run(async () => {
      const result = await discoveryService.cancelRun(organizationId, runId);
      runs.reload();
      return result.status === 'CANCELLED'
        ? 'Ejecución cancelada antes de procesarse.'
        : 'Cancelación solicitada: el worker la aplicará entre operaciones.';
    });
  };

  return (
    <div className="space-y-6">
      {canRunDiscovery && (
        <section className="card space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">Iniciar una ejecución</h2>
          {!campaignRunnable && (
            <Feedback variant="info">
              La campaña debe estar en estado <strong>Lista</strong> o <strong>En ejecución</strong> para ejecutar
              Discovery. Puedes cambiarla desde la pestaña Resumen.
            </Feedback>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="run-provider" className="label">
                Proveedor
              </label>
              <select
                id="run-provider"
                className="input"
                value={provider}
                onChange={(event) => setProvider(event.target.value as 'mock' | 'csv')}
              >
                <option value="mock">Simulado (mock)</option>
                <option value="csv">Importación CSV</option>
              </select>
            </div>
            <button type="button" className="btn-primary" disabled={action.pending || !campaignRunnable} onClick={() => void startRun()}>
              {action.pending ? 'Iniciando…' : 'Ejecutar Discovery'}
            </button>
          </div>

          {provider === 'csv' && (
            <div>
              <label htmlFor="run-csv" className="label">
                Contenido CSV (cabecera: company_name, domain, city, country, industry, source_url)
              </label>
              <textarea
                id="run-csv"
                className="input font-mono text-xs"
                rows={5}
                value={csv}
                onChange={(event) => setCsv(event.target.value)}
                placeholder={'company_name,domain,city\nAcme S.A.S.,acme.com,Bogotá'}
              />
              <input
                type="file"
                accept=".csv,text/csv"
                className="mt-2 block w-full text-sm text-slate-600"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void file.text().then(setCsv);
                }}
              />
            </div>
          )}
        </section>
      )}

      {action.error && <Feedback variant="error" onDismiss={() => action.setError(null)}>{action.error}</Feedback>}
      {action.success && <Feedback variant="success" onDismiss={() => action.setSuccess(null)}>{action.success}</Feedback>}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Historial de ejecuciones</h2>
          {hasActive && <span className="text-xs text-slate-500">Actualizando automáticamente…</span>}
          <button type="button" className="btn-secondary" onClick={runs.reload}>
            Actualizar
          </button>
        </div>

        {runs.loading && <LoadingState />}
        {runs.error && <Feedback variant="error">{runs.error}</Feedback>}
        {runs.data && runs.data.items.length === 0 && (
          <EmptyState title="Sin ejecuciones" description="Inicia una ejecución para descubrir empresas candidatas." />
        )}

        <div className="space-y-3">
          {runs.data?.items.map((run) => (
            <RunCard key={run.id} run={run} canCancel={canRunDiscovery} onCancel={() => void cancelRun(run.id)} />
          ))}
        </div>
      </section>
    </div>
  );
}

function RunCard({ run, canCancel, onCancel }: { run: DiscoveryRunType; canCancel: boolean; onCancel: () => void }): JSX.Element {
  const stats = parseProviderStats(run.providerStats);
  const active = isRunActive(run.status);

  return (
    <article className="card space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-800">
            Ejecución {run.id.slice(0, 8)}… <StatusChip status={run.status} labels={DISCOVERY_STATUS_LABELS} />
          </p>
          <p className="text-xs text-slate-500">
            Creada {formatDateTime(run.createdAt)} · inicio {formatDateTime(run.startedAt)} · fin {formatDateTime(run.finishedAt)} ·
            intentos: {run.attempts}
          </p>
        </div>
        {canCancel && active && (
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={Boolean(run.cancelRequestedAt)}>
            {run.cancelRequestedAt ? 'Cancelación solicitada' : 'Cancelar'}
          </button>
        )}
      </header>

      <p className="text-sm text-slate-600">{summarizeCounts(run)}</p>

      {run.errorMessage && (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">Error: {run.errorMessage}</p>
      )}

      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <caption className="sr-only">Estadísticas por proveedor</caption>
          <thead className="text-left uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-1 pr-4">Proveedor</th>
              <th className="py-1 pr-4">Encontrados</th>
              <th className="py-1 pr-4">Duración</th>
              <th className="py-1">Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {stats.map((stat) => (
              <tr key={stat.providerId}>
                <td className="py-1 pr-4 text-slate-700">{PROVIDER_LABELS[stat.providerId] ?? stat.providerId}</td>
                <td className="py-1 pr-4">{stat.found}</td>
                <td className="py-1 pr-4">{formatDuration(stat.durationMs)}</td>
                <td className="py-1 text-rose-600">{stat.error ?? '—'}</td>
              </tr>
            ))}
            {stats.length === 0 && (
              <tr>
                <td colSpan={4} className="py-2 text-slate-500">
                  Sin estadísticas todavía.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </article>
  );
}
