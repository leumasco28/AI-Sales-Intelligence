import { useAuth } from '../hooks/useAuth';
import { useBusinessContext } from '../hooks/useBusinessContext';

/**
 * Selector de negocio (BusinessProfile) dentro de la organización activa.
 * El negocio elegido se conserva en las vistas que lo usan para filtrar
 * productos, campañas y evaluaciones sin mezclarlos.
 */
export function BusinessSelector(): JSX.Element | null {
  const { activeOrganizationId } = useAuth();
  const { businesses, activeBusinessId, selectBusiness, loading } = useBusinessContext(activeOrganizationId);

  if (!activeOrganizationId) return null;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <label htmlFor="business-selector" className="text-sm font-medium text-slate-600">
        Negocio
      </label>
      <select
        id="business-selector"
        className="input max-w-xs"
        value={activeBusinessId ?? ''}
        onChange={(event) => selectBusiness(event.target.value || null)}
        disabled={loading || businesses.length === 0}
      >
        {businesses.length === 0 && <option value="">Sin negocios</option>}
        {businesses.map((business) => (
          <option key={business.id} value={business.id}>
            {business.name}
          </option>
        ))}
      </select>
    </div>
  );
}
