import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { request } from '../services/api';
import { OrgRequired } from '../components/OrgRequired';
import type { Activity, Approval, Paginated, Prospect } from '../types';

function StatCard({ label, value, hint }: { label: string; value: number; hint: string }): JSX.Element {
  return (
    <div className="card">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-3xl font-semibold text-slate-900">{value}</p>
      <p className="mt-1 text-xs text-slate-400">{hint}</p>
    </div>
  );
}

function DashboardContent({ organizationId }: { organizationId: string }): JSX.Element {
  const prospects = useAsyncData(
    () => request<Paginated<Prospect>>(`/organizations/${organizationId}/prospects?page=1&pageSize=1`),
    [organizationId],
  );
  const approvals = useAsyncData(
    () => request<Approval[]>(`/organizations/${organizationId}/approvals?status=PENDING`),
    [organizationId],
  );
  const activities = useAsyncData(
    () => request<Paginated<Activity>>(`/organizations/${organizationId}/activities?page=1&pageSize=5`),
    [organizationId],
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Panel</h1>
        <p className="text-sm text-slate-500">Resumen de la organización activa.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Prospectos"
          value={prospects.data?.total ?? 0}
          hint="Empresas registradas e importadas"
        />
        <StatCard
          label="Aprobaciones pendientes"
          value={approvals.data?.length ?? 0}
          hint="Mensajes esperando revisión humana"
        />
        <StatCard
          label="Actividades registradas"
          value={activities.data?.total ?? 0}
          hint="Historial comercial y de auditoría"
        />
      </div>

      <div className="card">
        <h2 className="text-lg font-semibold text-slate-900">Actividad reciente</h2>
        {activities.loading && <p className="mt-3 text-sm text-slate-500">Cargando…</p>}
        {activities.error && <p className="mt-3 text-sm text-rose-600">{activities.error}</p>}
        {activities.data && activities.data.items.length === 0 && (
          <p className="mt-3 text-sm text-slate-500">Todavía no hay actividad en esta organización.</p>
        )}
        <ul className="mt-3 divide-y divide-slate-100">
          {activities.data?.items.map((activity) => (
            <li key={activity.id} className="flex items-start justify-between gap-4 py-2 text-sm">
              <span className="text-slate-700">{activity.description ?? activity.activityType}</span>
              <time className="shrink-0 text-xs text-slate-400" dateTime={activity.createdAt}>
                {new Date(activity.createdAt).toLocaleString('es-CO')}
              </time>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function DashboardPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <DashboardContent organizationId={activeOrganizationId} />;
}
