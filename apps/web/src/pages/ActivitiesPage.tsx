import { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { request } from '../services/api';
import { OrgRequired } from '../components/OrgRequired';
import type { Activity, Paginated } from '../types';

function ActivitiesContent({ organizationId }: { organizationId: string }): JSX.Element {
  const [page, setPage] = useState(1);
  const activities = useAsyncData(
    () => request<Paginated<Activity>>(`/organizations/${organizationId}/activities?page=${page}&pageSize=20`),
    [organizationId, page],
  );

  const totalPages = activities.data
    ? Math.max(1, Math.ceil(activities.data.total / activities.data.pageSize))
    : 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Historial de actividades</h1>
        <p className="text-sm text-slate-500">Registro de cambios comerciales y de auditoría.</p>
      </div>

      <div className="card space-y-4">
        {activities.loading && <p className="text-sm text-slate-500">Cargando…</p>}
        {activities.error && <p className="text-sm text-rose-600">{activities.error}</p>}

        <ul className="divide-y divide-slate-100">
          {activities.data?.items.map((activity) => (
            <li key={activity.id} className="flex items-start justify-between gap-4 py-3">
              <div>
                <p className="text-sm text-slate-800">{activity.description ?? activity.activityType}</p>
                <p className="text-xs text-slate-500">
                  {activity.activityType.replaceAll('_', ' ')}
                  {activity.prospect ? ` · ${activity.prospect.companyName}` : ''}
                  {activity.user ? ` · ${activity.user.email}` : ''}
                </p>
              </div>
              <time className="shrink-0 text-xs text-slate-400" dateTime={activity.createdAt}>
                {new Date(activity.createdAt).toLocaleString('es-CO')}
              </time>
            </li>
          ))}
          {activities.data?.items.length === 0 && (
            <li className="py-2 text-sm text-slate-500">Sin actividades registradas.</li>
          )}
        </ul>

        <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-sm text-slate-600">
          <span>
            {activities.data?.total ?? 0} registro(s) · página {page} de {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-secondary"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Anterior
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              Siguiente
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ActivitiesPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <ActivitiesContent organizationId={activeOrganizationId} />;
}
