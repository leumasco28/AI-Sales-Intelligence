import { useEffect, useState, type FormEvent } from 'react';
import { useAsyncData } from '../../hooks/useAsyncData';
import { request } from '../../services/api';
import type { BusinessProfile, Campaign, Product } from '../../types';
import { Feedback } from '../../components/Feedback';

export interface CampaignFormValues {
  name: string;
  objective: string;
  businessProfileId: string;
  targetIndustries: string[];
  targetLocations: Array<{ country: string; city?: string }>;
  customerProfileText: string;
  productIds: string[];
  providers: string[];
  keywords: string[];
  excludedKeywords: string[];
  maxResultsPerProvider: number;
  minConfidence: number;
  maxDiscoveryRuns: number;
  maxCandidatesPerRun: number;
  maxProspects: number;
}

const DEFAULT_VALUES: CampaignFormValues = {
  name: '',
  objective: '',
  businessProfileId: '',
  targetIndustries: [],
  targetLocations: [],
  customerProfileText: '',
  productIds: [],
  providers: ['mock'],
  keywords: [],
  excludedKeywords: [],
  maxResultsPerProvider: 50,
  minConfidence: 0,
  maxDiscoveryRuns: 20,
  maxCandidatesPerRun: 100,
  maxProspects: 1000,
};

/** Convierte una campaña existente en valores del formulario. */
export function toFormValues(campaign: Campaign): CampaignFormValues {
  return {
    name: campaign.name,
    objective: campaign.objective ?? '',
    businessProfileId: campaign.businessProfileId,
    targetIndustries: campaign.targetIndustries ?? [],
    targetLocations: campaign.targetLocations ?? [],
    customerProfileText: campaign.customerProfile ? JSON.stringify(campaign.customerProfile, null, 2) : '',
    productIds: (campaign.products ?? []).map((item) => item.product.id),
    providers: campaign.searchConfig?.providers ?? ['mock'],
    keywords: campaign.searchConfig?.keywords ?? [],
    excludedKeywords: (campaign.searchConfig as { excludedKeywords?: string[] } | null)?.excludedKeywords ?? [],
    maxResultsPerProvider: campaign.searchConfig?.maxResultsPerProvider ?? 50,
    minConfidence: campaign.searchConfig?.minConfidence ?? 0,
    maxDiscoveryRuns: campaign.limits?.maxDiscoveryRuns ?? 20,
    maxCandidatesPerRun: campaign.limits?.maxCandidatesPerRun ?? 100,
    maxProspects: campaign.limits?.maxProspects ?? 1000,
  };
}

/**
 * Construye el cuerpo para la API. No valida reglas de negocio: solo transforma
 * el formulario (los esquemas Zod del backend son la autoridad).
 */
export function toPayload(values: CampaignFormValues, includeProfile: boolean): Record<string, unknown> {
  let customerProfile: Record<string, unknown> | undefined;
  if (values.customerProfileText.trim()) {
    customerProfile = JSON.parse(values.customerProfileText) as Record<string, unknown>;
  }

  return {
    ...(includeProfile ? { businessProfileId: values.businessProfileId } : {}),
    name: values.name.trim(),
    objective: values.objective.trim() || undefined,
    targetIndustries: values.targetIndustries,
    targetLocations: values.targetLocations,
    customerProfile: customerProfile ?? null,
    productIds: values.productIds,
    searchConfig: {
      providers: values.providers,
      keywords: values.keywords,
      excludedKeywords: values.excludedKeywords,
      maxResultsPerProvider: values.maxResultsPerProvider,
      minConfidence: values.minConfidence,
    },
    limits: {
      maxDiscoveryRuns: values.maxDiscoveryRuns,
      maxCandidatesPerRun: values.maxCandidatesPerRun,
      maxProspects: values.maxProspects,
    },
  };
}

function TagsInput({
  id,
  label,
  values,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
}): JSX.Element {
  const [draft, setDraft] = useState('');

  const add = (): void => {
    const value = draft.trim();
    if (!value || values.includes(value)) return;
    onChange([...values, value]);
    setDraft('');
  };

  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          className="input"
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn-secondary" onClick={add}>
          Añadir
        </button>
      </div>
      {values.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {values.map((value) => (
            <li key={value} className="badge bg-brand-50 text-brand-700">
              {value}
              <button
                type="button"
                className="ml-2 text-brand-700"
                aria-label={`Quitar ${value}`}
                onClick={() => onChange(values.filter((item) => item !== value))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface CampaignFormProps {
  organizationId: string;
  profiles: BusinessProfile[];
  initial?: Campaign;
  includeProfile?: boolean;
  submitLabel: string;
  submitting: boolean;
  error: string | null;
  onSubmit: (payload: Record<string, unknown>) => void;
}

export function CampaignForm({
  organizationId,
  profiles,
  initial,
  includeProfile = true,
  submitLabel,
  submitting,
  error,
  onSubmit,
}: CampaignFormProps): JSX.Element {
  const [values, setValues] = useState<CampaignFormValues>(
    initial ? toFormValues(initial) : { ...DEFAULT_VALUES, businessProfileId: profiles[0]?.id ?? '' },
  );
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!includeProfile && initial) setValues(toFormValues(initial));
  }, [initial, includeProfile]);

  const products = useAsyncData(
    () =>
      values.businessProfileId
        ? request<Product[]>(`/organizations/${organizationId}/profiles/${values.businessProfileId}/products`)
        : Promise.resolve<Product[]>([]),
    [organizationId, values.businessProfileId],
  );

  const set = <K extends keyof CampaignFormValues>(key: K, value: CampaignFormValues[K]): void =>
    setValues((current) => ({ ...current, [key]: value }));

  const addLocation = (): void => {
    set('targetLocations', [...values.targetLocations, { country: 'Colombia' }]);
  };

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault();
    setFormError(null);
    if (includeProfile && !values.businessProfileId) {
      setFormError('Seleccione un perfil de negocio.');
      return;
    }
    try {
      onSubmit(toPayload(values, includeProfile));
    } catch (cause) {
      setFormError(
        cause instanceof SyntaxError
          ? 'El perfil de cliente debe ser un JSON válido, por ejemplo {"cargo": "Gerente"}'
          : 'Revisa los datos del formulario.',
      );
    }
  };

  const toggle = (list: string[], value: string): string[] =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  return (
    <form className="space-y-6" onSubmit={handleSubmit}>
      {(error || formError) && <Feedback variant="error">{error ?? formError}</Feedback>}

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Datos generales</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="campaign-name" className="label">
              Nombre de la campaña
            </label>
            <input
              id="campaign-name"
              className="input"
              required
              minLength={2}
              maxLength={150}
              value={values.name}
              onChange={(event) => set('name', event.target.value)}
            />
          </div>
          {includeProfile && (
            <div>
              <label htmlFor="campaign-profile" className="label">
                Perfil de negocio
              </label>
              <select
                id="campaign-profile"
                className="input"
                required
                value={values.businessProfileId}
                onChange={(event) => {
                  set('businessProfileId', event.target.value);
                  set('productIds', []);
                }}
              >
                <option value="">Seleccione un perfil</option>
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <div>
          <label htmlFor="campaign-objective" className="label">
            Objetivo
          </label>
          <textarea
            id="campaign-objective"
            className="input"
            rows={2}
            value={values.objective}
            onChange={(event) => set('objective', event.target.value)}
          />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Segmentación</h2>
        <TagsInput
          id="campaign-industries"
          label="Sectores e industrias objetivo"
          values={values.targetIndustries}
          onChange={(next) => set('targetIndustries', next)}
          placeholder="logística, retail…"
        />

        <div>
          <span className="label">Ubicaciones</span>
          <ul className="space-y-2">
            {values.targetLocations.map((location, index) => (
              <li key={`${location.country}-${index}`} className="flex flex-wrap gap-2">
                <input
                  className="input max-w-48"
                  aria-label={`País ${index + 1}`}
                  placeholder="País"
                  value={location.country}
                  onChange={(event) =>
                    set('targetLocations', values.targetLocations.map((item, i) => (i === index ? { ...item, country: event.target.value } : item)))
                  }
                />
                <input
                  className="input max-w-48"
                  aria-label={`Ciudad ${index + 1}`}
                  placeholder="Ciudad (opcional)"
                  value={location.city ?? ''}
                  onChange={(event) =>
                    set('targetLocations', values.targetLocations.map((item, i) => (i === index ? { ...item, city: event.target.value || undefined } : item)))
                  }
                />
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => set('targetLocations', values.targetLocations.filter((_item, i) => i !== index))}
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-secondary mt-2" onClick={addLocation}>
            Añadir ubicación
          </button>
        </div>

        <div>
          <label htmlFor="campaign-customer" className="label">
            Perfil de cliente objetivo (JSON)
          </label>
          <textarea
            id="campaign-customer"
            className="input font-mono text-xs"
            rows={4}
            placeholder={'{"cargo": "Gerente de compras", "tamaño": "mediana empresa"}'}
            value={values.customerProfileText}
            onChange={(event) => set('customerProfileText', event.target.value)}
          />
          <p className="mt-1 text-xs text-slate-500">Debe ser un objeto JSON válido; vacío para no definirlo.</p>
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Productos y servicios asociados</h2>
        {!values.businessProfileId && <p className="text-sm text-slate-500">Seleccione un perfil primero.</p>}
        {values.businessProfileId && products.loading && <p className="text-sm text-slate-500">Cargando productos…</p>}
        {values.businessProfileId && products.error && <Feedback variant="error">{products.error}</Feedback>}
        {values.businessProfileId && products.data?.length === 0 && (
          <p className="text-sm text-slate-500">El perfil no tiene productos. Puede añadirlos en “Perfiles y productos”.</p>
        )}
        <ul className="space-y-1">
          {products.data?.map((product) => (
            <li key={product.id}>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={values.productIds.includes(product.id)}
                  onChange={() => set('productIds', toggle(values.productIds, product.id))}
                />
                {product.name}
                {!product.active && <span className="text-xs text-slate-400">(inactivo)</span>}
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Configuración de búsqueda</h2>
        <fieldset>
          <legend className="label">Proveedores habilitados</legend>
          <div className="space-y-1">
            {[
              { id: 'mock', label: 'Simulado (mock) — sin costo, para pruebas', enabled: true },
              { id: 'csv', label: 'Importación CSV', enabled: true },
              { id: 'http-search', label: 'Búsqueda HTTP externa', enabled: false },
              { id: 'http-directory', label: 'Directorio externo', enabled: false },
            ].map((provider) => (
              <label key={provider.id} className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  disabled={!provider.enabled}
                  checked={values.providers.includes(provider.id)}
                  onChange={() => set('providers', toggle(values.providers, provider.id))}
                />
                {provider.label}
                {!provider.enabled && <span className="text-xs text-slate-400">(no configurado)</span>}
              </label>
            ))}
          </div>
          {values.providers.length === 0 && (
            <p className="mt-1 text-xs text-rose-600">Seleccione al menos un proveedor.</p>
          )}
        </fieldset>

        <TagsInput
          id="campaign-keywords"
          label="Palabras clave"
          values={values.keywords}
          onChange={(next) => set('keywords', next)}
          placeholder="distribuidores de empaques…"
        />
        <TagsInput
          id="campaign-excluded"
          label="Términos excluidos"
          values={values.excludedKeywords}
          onChange={(next) => set('excludedKeywords', next)}
          placeholder="holding, franquicia…"
        />

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="campaign-max-results" className="label">
              Máximo de resultados por proveedor (1–500)
            </label>
            <input
              id="campaign-max-results"
              type="number"
              className="input"
              min={1}
              max={500}
              value={values.maxResultsPerProvider}
              onChange={(event) => set('maxResultsPerProvider', Number(event.target.value))}
            />
          </div>
          <div>
            <label htmlFor="campaign-min-confidence" className="label">
              Confianza mínima (0–1)
            </label>
            <input
              id="campaign-min-confidence"
              type="number"
              className="input"
              min={0}
              max={1}
              step={0.05}
              value={values.minConfidence}
              onChange={(event) => set('minConfidence', Number(event.target.value))}
            />
          </div>
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Límites de ejecución</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="limits-runs" className="label">
              Ejecuciones máximas
            </label>
            <input
              id="limits-runs"
              type="number"
              className="input"
              min={1}
              max={1000}
              value={values.maxDiscoveryRuns}
              onChange={(event) => set('maxDiscoveryRuns', Number(event.target.value))}
            />
          </div>
          <div>
            <label htmlFor="limits-candidates" className="label">
              Candidatos por ejecución
            </label>
            <input
              id="limits-candidates"
              type="number"
              className="input"
              min={1}
              max={1000}
              value={values.maxCandidatesPerRun}
              onChange={(event) => set('maxCandidatesPerRun', Number(event.target.value))}
            />
          </div>
          <div>
            <label htmlFor="limits-prospects" className="label">
              Prospectos por campaña
            </label>
            <input
              id="limits-prospects"
              type="number"
              className="input"
              min={1}
              max={100000}
              value={values.maxProspects}
              onChange={(event) => set('maxProspects', Number(event.target.value))}
            />
          </div>
        </div>
      </section>

      <div className="flex justify-end">
        <button type="submit" className="btn-primary" disabled={submitting}>
          {submitting ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
