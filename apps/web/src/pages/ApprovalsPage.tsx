import { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { request } from '../services/api';
import { OrgRequired } from '../components/OrgRequired';
import { StatusBadge } from '../components/StatusBadge';
import type { Approval } from '../types';

function ApprovalsContent({ organizationId }: { organizationId: string }): JSX.Element {
  const [filter, setFilter] = useState<'PENDING' | ''>('PENDING');
  const [comments, setComments] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const approvals = useAsyncData(
    () =>
      request<Approval[]>(
        `/organizations/${organizationId}/approvals${filter ? `?status=${filter}` : ''}`,
      ),
    [organizationId, filter],
  );

  const decide = async (approvalId: string, decision: 'APPROVED' | 'REJECTED'): Promise<void> => {
    setError(null);
    try {
      await request(`/organizations/${organizationId}/approvals/${approvalId}/decision`, {
        method: 'POST',
        body: { decision, comment: comments[approvalId] || undefined },
      });
      approvals.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Bandeja de aprobaciones</h1>
          <p className="text-sm text-slate-500">
            Ningún mensaje se envía sin aprobación humana. Aprobar no envía: solo autoriza.
          </p>
        </div>
        <div>
          <label htmlFor="approval-filter" className="label">
            Mostrar
          </label>
          <select
            id="approval-filter"
            className="input"
            value={filter}
            onChange={(event) => setFilter(event.target.value as 'PENDING' | '')}
          >
            <option value="PENDING">Pendientes</option>
            <option value="">Todas</option>
          </select>
        </div>
      </div>

      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {approvals.loading && <p className="text-sm text-slate-500">Cargando…</p>}
      {approvals.error && <p className="text-sm text-rose-600">{approvals.error}</p>}
      {approvals.data?.length === 0 && (
        <div className="card text-sm text-slate-500">No hay aprobaciones para mostrar.</div>
      )}

      <div className="space-y-4">
        {approvals.data?.map((approval) => (
          <article key={approval.id} className="card space-y-3">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {approval.prospect?.companyName ?? 'Sin prospecto asociado'}
                </h2>
                <p className="text-xs text-slate-500">
                  {approval.approvalType.replaceAll('_', ' ')} ·{' '}
                  {new Date(approval.createdAt).toLocaleString('es-CO')}
                  {approval.reviewer ? ` · revisado por ${approval.reviewer.email}` : ''}
                </p>
              </div>
              <StatusBadge status={approval.status} />
            </header>

            <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
              {JSON.stringify(approval.content, null, 2)}
            </pre>

            {approval.status === 'PENDING' ? (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-52 flex-1">
                  <label htmlFor={`comment-${approval.id}`} className="label">
                    Comentario (opcional)
                  </label>
                  <input
                    id={`comment-${approval.id}`}
                    className="input"
                    value={comments[approval.id] ?? ''}
                    onChange={(event) =>
                      setComments((current) => ({ ...current, [approval.id]: event.target.value }))
                    }
                  />
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void decide(approval.id, 'APPROVED')}
                >
                  Aprobar
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  onClick={() => void decide(approval.id, 'REJECTED')}
                >
                  Rechazar
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Revisado el {approval.reviewedAt ? new Date(approval.reviewedAt).toLocaleString('es-CO') : '—'}.
              </p>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

export function ApprovalsPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <ApprovalsContent organizationId={activeOrganizationId} />;
}
