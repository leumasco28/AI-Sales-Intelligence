import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePermissions } from '../hooks/usePermissions';
import { campaignsService } from '../services/campaigns';
import { request } from '../services/api';
import { OrgRequired } from '../components/OrgRequired';
import { Feedback } from '../components/Feedback';
import { ErrorState, LoadingState } from '../components/States';
import { StatusChip } from '../components/StatusChip';
import { CampaignForm } from '../features/campaigns/CampaignForm';
import { DiscoveryRunsTab } from '../features/discovery/DiscoveryRunsTab';
import { DiscoveryResultsTab } from '../features/discovery/DiscoveryResultsTab';
import { ProspectReviewTab } from '../features/discovery/ProspectReviewTab';
import {
  CAMPAIGN_STATUS_LABELS,
  formatDateTime,
} from '../lib/format';
import type { BusinessProfile, Campaign } from '../types';

type Tab = 'summary' | 'config' | 'runs' | 'results' | 'review';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'summary', label: 'Resumen' },
  { id: 'config', label: 'Configuración' },
  { id: 'runs', label: 'Ejecuciones' },
  { id: 'results', label: 'Resultados' },
  { id: 'review', label: 'Revisión de prospectos' },
];

/** Transiciones que se ofrecen en la UI; la API valida igualmente. */
const NEXT_STATUS: Record<string, Array<{ status: string; label: string }>> = {
  DRAFT: [{ status: 'READY', label: 'Marcar como lista' }],
  READY: [
    { status: 'RUNNING', label: 'Iniciar' },
    { status: 'DRAFT', label: 'Volver a borrador' },
  ],
  RUNNING: [
    { status: 'PAUSED', label: 'Pausar' },
    { status: 'COMPLETED', label: 'Completar' },
  ],
  PAUSED: [
    { status: 'RUNNING', label: 'Reanudar' },
    { status: 'COMPLETED', label: 'Completar' },
  ],
  COMPLETED: [],
};

function CampaignDetailContent({ organizationId }: { organizationId: string }): JSX.Element {
  const { campaignId = '' } = useParams();
  const navigate = useNavigate();
  const { canManageCampaigns } = usePermissions();
  const [tab, setTab] = useState<Tab>('summary');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const campaign = useAsyncData(
    () => campaignsService.get(organizationId, campaignId),
    [organizationId, campaignId],
  );
  const profiles = useAsyncData(
    () => request<BusinessProfile[]>(`/organizations/${organizationId}/profiles`),
    [organizationId],
  );

  const data = campaign.data as Campaign | null;
  const runnable = data?.status === 'READY' || data?.status === 'RUNNING';

  const changeStatus = async (status: string): Promise<void> => {
    setBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await campaignsService.changeStatus(organizationId, campaignId, status);
      campaign.reload();
      setActionMessage(`Estado actualizado a ${status}.`);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Error al cambiar el estado');
    } finally {
      setBusy(false);
    }
  };

  const archive = async (): Promise<void> => {
    setBusy(true);
    setActionError(null);
    try {
      const result = await campaignsService.archive(organizationId, campaignId);
      if (result.deleted) {
        navigate('/campaigns', { replace: true });
        return;
      }
      campaign.reload();
      setActionMessage('Campaña archivada: se conserva el historial.');
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Error al archivar');
    } finally {
      setBusy(false);
    }
  };

  if (campaign.loading) return <LoadingState />;
  if (campaign.error) return <ErrorState message={campaign.error} onRetry={campaign.reload} />;
  if (!data) return <ErrorState message="Campaña no encontrada" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/campaigns" className="text-sm text-brand-600 hover:underline">
            ← Campañas
          </Link>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">{data.name}</h1>
          <p className="text-sm text-slate-500">
            {data.businessProfile?.name ?? 'Sin perfil'} · actualizada {formatDateTime(data.updatedAt)}
          </p>
        </div>
        <StatusChip status={data.status} labels={CAMPAIGN_STATUS_LABELS} />
      </div>

      {actionError && <Feedback variant="error" onDismiss={() => setActionError(null)}>{actionError}</Feedback>}
      {actionMessage && <Feedback variant="success" onDismiss={() => setActionMessage(null)}>{actionMessage}</Feedback>}

      <nav className="flex flex-wrap gap-1 border-b border-slate-200" aria-label="Secciones de la campaña">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`rounded-t-lg px-4 py-2 text-sm font-medium ${
              tab === item.id ? 'border-b-2 border-brand-600 text-brand-700' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {tab === 'summary' && (
        <div className="space-y-4">
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold text-slate-900">Resumen</h2>
            <dl className="grid gap-3 text-sm md:grid-cols-3">
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Estado</dt>
                <dd>{data.status}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Candidatos</dt>
                <dd>{data.prospectCount ?? 0}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Ejecuciones</dt>
                <dd>{data.discoveryRunCount ?? 0}</dd>
              </div>
              <div className="md:col-span-3">
                <dt className="text-xs uppercase tracking-wide text-slate-500">Objetivo</dt>
                <dd>{data.objective ?? 'Sin objetivo definido'}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Industrias</dt>
                <dd>{data.targetIndustries.length > 0 ? data.targetIndustries.join(', ') : 'Todas'}</dd>
              </div>
              <div className="md:col-span-2">
                <dt className="text-xs uppercase tracking-wide text-slate-500">Ubicaciones</dt>
                <dd>
                  {(data.targetLocations ?? []).length > 0
                    ? (data.targetLocations ?? []).map((item) => [item.city, item.country].filter(Boolean).join(', ')).join(' · ')
                    : 'Todas'}
                </dd>
              </div>
            </dl>
          </section>

          <section className="card space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">Límites configurados</h2>
            <p className="text-sm text-slate-700">
              Ejecuciones máximas: {data.limits?.maxDiscoveryRuns ?? 'por defecto'} · candidatos por ejecución:{' '}
              {data.limits?.maxCandidatesPerRun ?? 'por defecto'} · prospectos: {data.limits?.maxProspects ?? 'por defecto'}
            </p>
          </section>

          {canManageCampaigns && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold text-slate-900">Acciones</h2>
              <div className="flex flex-wrap gap-2">
                {(NEXT_STATUS[data.status] ?? []).map((transition) => (
                  <button
                    key={transition.status}
                    type="button"
                    className="btn-primary"
                    disabled={busy}
                    onClick={() => void changeStatus(transition.status)}
                  >
                    {transition.label}
                  </button>
                ))}
                {data.status !== 'COMPLETED' && (
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void archive()}>
                    Archivar campaña
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Las transiciones las valida la API; la interfaz solo ofrece las permitidas.
              </p>
            </section>
          )}
        </div>
      )}

      {tab === 'config' &&
        (canManageCampaigns ? (
          <CampaignForm
            organizationId={organizationId}
            profiles={profiles.data ?? []}
            initial={data}
            includeProfile={false}
            submitLabel="Guardar configuración"
            submitting={busy}
            error={actionError}
            onSubmit={(payload) => {
              setBusy(true);
              setActionError(null);
              setActionMessage(null);
              void campaignsService
                .update(organizationId, campaignId, payload as never)
                .then(() => {
                  campaign.reload();
                  setActionMessage('Configuración guardada.');
                })
                .catch((cause: unknown) =>
                  setActionError(cause instanceof Error ? cause.message : 'Error al guardar'),
                )
                .finally(() => setBusy(false));
            }}
          />
        ) : (
          <Feedback variant="info">Tu rol permite consultar la configuración, pero no editarla.</Feedback>
        ))}

      {tab === 'runs' && (
        <DiscoveryRunsTab organizationId={organizationId} campaignId={campaignId} campaignRunnable={runnable} />
      )}
      {tab === 'results' && <DiscoveryResultsTab organizationId={organizationId} campaignId={campaignId} />}
      {tab === 'review' && <ProspectReviewTab organizationId={organizationId} campaignId={campaignId} />}
    </div>
  );
}

export function CampaignDetailPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <CampaignDetailContent organizationId={activeOrganizationId} />;
}
