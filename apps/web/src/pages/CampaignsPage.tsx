import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePermissions } from '../hooks/usePermissions';
import { campaignsService } from '../services/campaigns';
import { request } from '../services/api';
import { OrgRequired } from '../components/OrgRequired';
import { StatusChip } from '../components/StatusChip';
import { Pagination } from '../components/Pagination';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { CAMPAIGN_STATUS_LABELS, formatDateTime } from '../lib/format';
import type { BusinessProfile, Campaign, Paginated } from '../types';

function CampaignsContent({ organizationId }: { organizationId: string }): JSX.Element {
  const { canManageCampaigns } = usePermissions();
  const [status, setStatus] = useState('');
  const [profileId, setProfileId] = useState('');
  const [page, setPage] = useState(1);

  const profiles = useAsyncData(
    () => request<BusinessProfile[]>(`/organizations/${organizationId}/profiles`),
    [organizationId],
  );

  const campaigns = useAsyncData(
    () =>
      campaignsService.list(organizationId, {
        status: status || undefined,
        businessProfileId: profileId || undefined,
        page,
        pageSize: 10,
      }),
    [organizationId, status, profileId, page],
  );

  const data = campaigns.data as Paginated<Campaign> | null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Campañas</h1>
          <p className="text-sm text-slate-500">Prospección, configuración de búsqueda y ejecuciones de Discovery.</p>
        </div>
        {canManageCampaigns && (
          <Link to="/campaigns/new" className="btn-primary">
            Nueva campaña
          </Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => event.preventDefault()}>
        <div>
          <label htmlFor="filter-status" className="label">
            Estado
          </label>
          <select
            id="filter-status"
            className="input"
            value={status}
            onChange={(event) => {
              setPage(1);
              setStatus(event.target.value);
            }}
          >
            <option value="">Todos</option>
            {Object.entries(CAMPAIGN_STATUS_LABELS).map(([value, item]) => (
              <option key={value} value={value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="filter-profile" className="label">
            Perfil de negocio
          </label>
          <select
            id="filter-profile"
            className="input"
            value={profileId}
            onChange={(event) => {
              setPage(1);
              setProfileId(event.target.value);
            }}
          >
            <option value="">Todos</option>
            {profiles.data?.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn-secondary" onClick={campaigns.reload}>
          Actualizar
        </button>
      </form>

      {campaigns.loading && <LoadingState />}
      {campaigns.error && <ErrorState message={campaigns.error} onRetry={campaigns.reload} />}
      {data && data.items.length === 0 && (
        <EmptyState
          title="Aún no hay campañas"
          description="Crea una campaña para configurar la búsqueda y ejecutar Discovery."
          action={
            canManageCampaigns ? (
              <Link to="/campaigns/new" className="btn-primary">
                Nueva campaña
              </Link>
            ) : undefined
          }
        />
      )}

      {data && data.items.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Campaña</th>
                <th className="px-4 py-3">Perfil</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3">Candidatos</th>
                <th className="px-4 py-3">Ejecuciones</th>
                <th className="px-4 py-3">Actualizada</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((campaign) => (
                <tr key={campaign.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-800">{campaign.name}</td>
                  <td className="px-4 py-3 text-slate-600">{campaign.businessProfile?.name ?? '—'}</td>
                  <td className="px-4 py-3">
                    <StatusChip status={campaign.status} labels={CAMPAIGN_STATUS_LABELS} />
                  </td>
                  <td className="px-4 py-3 text-slate-600">{campaign.prospectCount ?? 0}</td>
                  <td className="px-4 py-3 text-slate-600">{campaign.discoveryRunCount ?? 0}</td>
                  <td className="px-4 py-3 text-slate-500">{formatDateTime(campaign.updatedAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link to={`/campaigns/${campaign.id}`} className="btn-secondary">
                      Detalle
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} />
        </div>
      )}
    </div>
  );
}

export function CampaignsPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <CampaignsContent organizationId={activeOrganizationId} />;
}
