import { useAuth } from '../hooks/useAuth';
import { hasAtLeastRole, type Role } from '@ai-sales/shared';

/** Permisos de UI derivados de la membresía activa (la API vuelve a validarlos). */
export function usePermissions(): {
  role: Role | null;
  canView: boolean;
  canManageCampaigns: boolean;
  canRunDiscovery: boolean;
  canReview: boolean;
} {
  const { memberships, activeOrganizationId } = useAuth();
  const membership = memberships.find((item) => item.organizationId === activeOrganizationId);
  const role = (membership?.role as Role | undefined) ?? null;

  return {
    role,
    canView: role !== null,
    canManageCampaigns: role !== null && hasAtLeastRole(role, 'MANAGER'),
    canRunDiscovery: role !== null && hasAtLeastRole(role, 'RESEARCHER'),
    canReview: role !== null && hasAtLeastRole(role, 'RESEARCHER'),
  };
}
