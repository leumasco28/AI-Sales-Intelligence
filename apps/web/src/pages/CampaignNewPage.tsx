import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { request } from '../services/api';
import { campaignsService } from '../services/campaigns';
import { OrgRequired } from '../components/OrgRequired';
import { Feedback } from '../components/Feedback';
import { EmptyState, LoadingState } from '../components/States';
import { CampaignForm } from '../features/campaigns/CampaignForm';
import type { BusinessProfile, Campaign } from '../types';

function CampaignNewContent({ organizationId }: { organizationId: string }): JSX.Element {
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const profiles = useAsyncData(
    () => request<BusinessProfile[]>(`/organizations/${organizationId}/profiles`),
    [organizationId],
  );

  const handleSubmit = async (payload: Record<string, unknown>): Promise<void> => {
    setSubmitting(true);
    setError(null);
    try {
      const campaign = await campaignsService.create(organizationId, payload as never);
      navigate(`/campaigns/${campaign.id}`, { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No fue posible crear la campaña');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Nueva campaña</h1>
        <p className="text-sm text-slate-500">Configura el perfil, la segmentación y los límites de búsqueda.</p>
      </div>

      {profiles.loading && <LoadingState />}
      {profiles.error && <Feedback variant="error">{profiles.error}</Feedback>}
      {profiles.data && profiles.data.length === 0 && (
        <EmptyState
          title="No hay perfiles de negocio"
          description="Crea primero un perfil comercial con sus productos en “Perfiles y productos”."
        />
      )}

      {profiles.data && profiles.data.length > 0 && (
        <CampaignForm
          organizationId={organizationId}
          profiles={profiles.data}
          submitLabel="Crear campaña"
          submitting={submitting}
          error={error}
          onSubmit={(payload) => void handleSubmit(payload)}
        />
      )}
    </div>
  );
}

export function CampaignNewPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <CampaignNewContent organizationId={activeOrganizationId} />;
}

export type { Campaign };
