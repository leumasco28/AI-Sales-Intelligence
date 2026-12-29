import { useCallback, useEffect, useState } from 'react';
import { request } from '../services/api';
import type { BusinessProfile } from '../types';

const STORAGE_KEY = 'aisi.activeBusinessProfile';

/**
 * Negocio activo (El Regio, KMuffis…) dentro de la organización.
 *
 * El identificador se guarda por organización para no mezclar negocios al
 * cambiar de una a otra. Cada vista filtra sus productos, campañas y
 * evaluaciones por este id.
 */
export function useBusinessContext(organizationId: string | null): {
  businesses: BusinessProfile[];
  activeBusinessId: string | null;
  activeBusiness: BusinessProfile | null;
  selectBusiness: (id: string | null) => void;
  loading: boolean;
  error: string | null;
} {
  const [businesses, setBusinesses] = useState<BusinessProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(null);

  const storageKey = organizationId ? `${STORAGE_KEY}.${organizationId}` : null;

  useEffect(() => {
    if (!organizationId) {
      setBusinesses([]);
      setActiveBusinessId(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    request<BusinessProfile[]>(`/organizations/${organizationId}/profiles`)
      .then((items) => {
        if (cancelled) return;
        setBusinesses(items);
        const saved = storageKey ? localStorage.getItem(storageKey) : null;
        const valid = saved && items.some((item) => item.id === saved);
        setActiveBusinessId(valid ? saved : (items[0]?.id ?? null));
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Error inesperado');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [organizationId, storageKey]);

  const selectBusiness = useCallback(
    (id: string | null) => {
      setActiveBusinessId(id);
      if (storageKey && id) localStorage.setItem(storageKey, id);
    },
    [storageKey],
  );

  return {
    businesses,
    activeBusinessId,
    activeBusiness: businesses.find((item) => item.id === activeBusinessId) ?? null,
    selectBusiness,
    loading,
    error,
  };
}
