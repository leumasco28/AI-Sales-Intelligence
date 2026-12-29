import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { useBusinessContext } from '../hooks/useBusinessContext';
import { researchApi, type RubricRow } from '../services/research';
import { OrgRequired } from '../components/OrgRequired';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { formatDateTime } from '../lib/format';

interface CriterionDraft {
  key: string;
  name: string;
  type: 'PRESENCE' | 'COUNT_BAND' | 'SECTOR_MATCH' | 'BOOLEAN' | 'CUSTOM';
  weight: string;
  required: boolean;
  description: string;
}

const EMPTY_CRITERION: CriterionDraft = { key: '', name: '', type: 'PRESENCE', weight: '10', required: false, description: '' };

/** Tipos admitidos por el contrato de rúbricas del backend. */
const CRITERION_TYPES: Array<CriterionDraft['type']> = ['PRESENCE', 'COUNT_BAND', 'SECTOR_MATCH', 'BOOLEAN', 'CUSTOM'];

function RubricsContent({ organizationId }: { organizationId: string }): JSX.Element {
  const { businesses, activeBusinessId, selectBusiness, loading: businessesLoading } = useBusinessContext(organizationId);
  const rubrics = useAsyncData(
    () => (activeBusinessId ? researchApi.listRubrics(organizationId, activeBusinessId) : Promise.resolve({ items: [] as RubricRow[] })),
    [organizationId, activeBusinessId],
  );

  const [name, setName] = useState('');
  const [criteria, setCriteria] = useState<CriterionDraft[]>([{ ...EMPTY_CRITERION }]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    setSuccess(null);
  }, [activeBusinessId]);

  const updateCriterion = (index: number, patch: Partial<CriterionDraft>): void => {
    setCriteria((current) => current.map((item, position) => (position === index ? { ...item, ...patch } : item)));
  };

  const totalWeight = criteria.reduce((total, item) => total + (Number(item.weight) || 0), 0);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!activeBusinessId) {
      setError('Seleccione un negocio.');
      return;
    }
    // Validación explícita: nunca un fallo silencioso.
    const invalidCriterion = criteria.find((item) => item.key.trim().length < 2 || item.name.trim().length < 3);
    if (invalidCriterion) {
      setError('Cada criterio necesita una clave (≥ 2 caracteres) y un nombre (≥ 3 caracteres).');
      return;
    }
    if (Math.round(totalWeight) !== 100) {
      setError(`Los pesos deben sumar exactamente 100 (ahora suman ${totalWeight}).`);
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);

    void (async () => {
      try {
        await researchApi.createRubric(organizationId, {
          businessProfileId: activeBusinessId,
          name,
          criteria: criteria.map((item) => ({
            key: item.key,
            name: item.name,
            type: item.type,
            weight: Number(item.weight),
            required: item.required,
            description: item.description || null,
          })),
        });
        setName('');
        setCriteria([{ ...EMPTY_CRITERION }]);
        setSuccess('Rúbrica creada como nueva versión.');
        rubrics.reload();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Error inesperado');
      } finally {
        setBusy(false);
      }
    })();
  };

  const byBusiness = rubrics.data?.items ?? [];
  const versions = [...new Set(byBusiness.map((item) => item.version))].sort((a, b) => b - a);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Rúbricas comerciales</h1>
          <p className="text-sm text-slate-500">Cada negocio tiene su propia rúbrica; cambiar los criterios crea una versión nueva.</p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="rubric-business" className="text-sm font-medium text-slate-600">Negocio</label>
          <select
            id="rubric-business"
            className="input max-w-xs"
            value={activeBusinessId ?? ''}
            onChange={(event) => selectBusiness(event.target.value || null)}
            disabled={businessesLoading || businesses.length === 0}
          >
            {businesses.length === 0 && <option value="">Sin negocios</option>}
            {businesses.map((business) => (
              <option key={business.id} value={business.id}>{business.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Versiones de la rúbrica</h2>
          {rubrics.loading && <LoadingState />}
          {rubrics.error && <ErrorState message={rubrics.error} onRetry={rubrics.reload} />}
          {!rubrics.loading && byBusiness.length === 0 && (
            <EmptyState title="Sin rúbricas" description="Cree la primera versión con el formulario." />
          )}
          <ul className="divide-y divide-slate-100">
            {byBusiness.map((rubric) => (
              <li key={rubric.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-800">v{rubric.version} · {rubric.name}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${rubric.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                    {rubric.active ? 'activa' : 'inactiva'}
                  </span>
                </div>
                <ul className="mt-2 space-y-1 text-xs text-slate-600">
                  {rubric.criteria.map((criterion) => (
                    <li key={criterion.key}>
                      {criterion.name} · peso {criterion.weight}{criterion.required ? ' · imprescindible' : ''}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {versions.length > 1 && (
            <p className="text-xs text-slate-500">Las evaluaciones antiguas conservan la versión con la que se hicieron.</p>
          )}
        </section>

        <section className="card space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Nueva versión</h2>
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          {success && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{success}</p>}
          {!activeBusinessId && <p className="text-sm text-slate-500">Seleccione un negocio.</p>}

          <form className="space-y-4" onSubmit={submit}>
            <div>
              <label htmlFor="rubric-name" className="label">Nombre de la rúbrica</label>
              <input id="rubric-name" className="input" required minLength={3} value={name} onChange={(event) => setName(event.target.value)} />
            </div>

            <div className="space-y-3">
              {criteria.map((criterion, index) => (
                <fieldset key={index} className="rounded-lg border border-slate-200 p-3">
                  <legend className="px-1 text-xs font-medium text-slate-600">Criterio {index + 1}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <label className="label" htmlFor={`c-key-${index}`}>Clave</label>
                      <input id={`c-key-${index}`} className="input" required minLength={2} value={criterion.key}
                        onChange={(event) => updateCriterion(index, { key: event.target.value })} />
                    </div>
                    <div>
                      <label className="label" htmlFor={`c-name-${index}`}>Nombre</label>
                      <input id={`c-name-${index}`} className="input" required minLength={3} value={criterion.name}
                        onChange={(event) => updateCriterion(index, { name: event.target.value })} />
                    </div>
                    <div>
                      <label className="label" htmlFor={`c-type-${index}`}>Tipo</label>
                      <select id={`c-type-${index}`} className="input" value={criterion.type}
                        onChange={(event) => updateCriterion(index, { type: event.target.value as CriterionDraft['type'] })}>
                        {CRITERION_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="label" htmlFor={`c-weight-${index}`}>Peso</label>
                      <input id={`c-weight-${index}`} className="input" type="number" min={0} max={100} step="0.1" value={criterion.weight}
                        onChange={(event) => updateCriterion(index, { weight: event.target.value })} />
                    </div>
                  </div>
                  <div className="mt-2">
                    <label className="label" htmlFor={`c-desc-${index}`}>Descripción</label>
                    <input id={`c-desc-${index}`} className="input" value={criterion.description}
                      onChange={(event) => updateCriterion(index, { description: event.target.value })} />
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <label className="flex items-center gap-2 text-sm text-slate-600">
                      <input type="checkbox" checked={criterion.required}
                        onChange={(event) => updateCriterion(index, { required: event.target.checked })} />
                      Imprescindible (sin datos no hay puntuación)
                    </label>
                    {criteria.length > 1 && (
                      <button type="button" className="btn-secondary" onClick={() => setCriteria((current) => current.filter((_, position) => position !== index))}>
                        Quitar
                      </button>
                    )}
                  </div>
                </fieldset>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="btn-secondary" onClick={() => setCriteria((current) => [...current, { ...EMPTY_CRITERION }])}>
                Añadir criterio
              </button>
              <span className={`text-xs ${Math.round(totalWeight) === 100 ? 'text-emerald-600' : 'text-amber-600'}`}>
                Peso total: {totalWeight} {Math.round(totalWeight) === 100 ? '(correcto)' : '(debe sumar 100)'}
              </span>
            </div>

            <button type="submit" className="btn-primary" disabled={busy || !activeBusinessId}>
              {busy ? 'Guardando…' : 'Crear versión'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

export function RubricsPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <RubricsContent organizationId={activeOrganizationId} />;
}

void formatDateTime;