import { useState } from 'react';
import { useAsyncData } from '../../hooks/useAsyncData';
import { useActionState } from '../../hooks/usePolling';
import { usePermissions } from '../../hooks/usePermissions';
import { discoveryService } from '../../services/discovery';
import { Feedback } from '../../components/Feedback';
import { EmptyState, LoadingState } from '../../components/States';
import { Pagination } from '../../components/Pagination';
import { StatusChip } from '../../components/StatusChip';
import {
  REVIEW_STATUS_LABELS,
  formatDateTime,
  possibleDuplicateFromNote,
} from '../../lib/format';
import type { CampaignProspectLink } from '../../types';

/**
 * Revisión de candidatos: detalle, evidencias, historial de correcciones,
 * edición de datos, aceptar o descartar. Aceptar NO crea contactos ni comunicaciones.
 */
export function ProspectReviewTab({
  organizationId,
  campaignId,
}: {
  organizationId: string;
  campaignId: string;
}): JSX.Element {
  const { canReview } = usePermissions();
  const [reviewStatus, setReviewStatus] = useState('PENDING');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<CampaignProspectLink | null>(null);

  const candidates = useAsyncData(
    () =>
      discoveryService.listCampaignProspects(organizationId, campaignId, {
        reviewStatus: reviewStatus || undefined,
        page,
        pageSize: 10,
      }),
    [organizationId, campaignId, reviewStatus, page],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="review-filter" className="label">
            Estado de revisión
          </label>
          <select
            id="review-filter"
            className="input"
            value={reviewStatus}
            onChange={(event) => {
              setPage(1);
              setReviewStatus(event.target.value);
            }}
          >
            <option value="">Todos</option>
            <option value="PENDING">Pendientes</option>
            <option value="ACCEPTED">Aceptados</option>
            <option value="DISCARDED">Descartados</option>
          </select>
        </div>
        <button type="button" className="btn-secondary" onClick={candidates.reload}>
          Actualizar
        </button>
      </div>

      {candidates.loading && <LoadingState />}
      {candidates.error && <Feedback variant="error">{candidates.error}</Feedback>}
      {candidates.data && candidates.data.items.length === 0 && (
        <EmptyState
          title="Sin candidatos"
          description="Ejecuta Discovery para generar candidatos que revisar."
        />
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-2">
          {candidates.data?.items.map((item) => (
            <button
              key={item.prospectId}
              type="button"
              onClick={() => setSelected(item)}
              className={`w-full rounded-xl border bg-white p-4 text-left shadow-sm transition hover:border-brand-500 ${
                selected?.prospectId === item.prospectId ? 'border-brand-500 ring-1 ring-brand-500' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium text-slate-800">{item.prospect.companyName}</p>
                <StatusChip status={item.reviewStatus} labels={REVIEW_STATUS_LABELS} />
              </div>
              <p className="text-xs text-slate-500">
                {item.prospect.domain ?? 'Sin dominio'} · {item.prospect.city ?? 'Sin ciudad'} ·{' '}
                {item.discoveryProvider ?? 'origen desconocido'}
              </p>
              {possibleDuplicateFromNote(item.reviewNote) && (
                <span className="badge mt-2 bg-amber-100 text-amber-800">Posible duplicado</span>
              )}
            </button>
          ))}
        </div>

        <div>
          {selected ? (
            <CandidateDetail
              organizationId={organizationId}
              campaignId={campaignId}
              candidate={selected}
              canReview={canReview}
              onReviewed={() => {
                setSelected(null);
                candidates.reload();
              }}
            />
          ) : (
            <EmptyState title="Selecciona un candidato" description="Verás sus datos, evidencias e historial." />
          )}
        </div>
      </div>

      {candidates.data && (
        <Pagination
          page={candidates.data.page}
          pageSize={candidates.data.pageSize}
          total={candidates.data.total}
          onChange={setPage}
        />
      )}
    </div>
  );
}

const EDITABLE_FIELDS = [
  { name: 'companyName', label: 'Nombre' },
  { name: 'domain', label: 'Dominio' },
  { name: 'city', label: 'Ciudad' },
  { name: 'country', label: 'País' },
  { name: 'industry', label: 'Sector' },
] as const;

function CandidateDetail({
  organizationId,
  campaignId,
  candidate,
  canReview,
  onReviewed,
}: {
  organizationId: string;
  campaignId: string;
  candidate: CampaignProspectLink;
  canReview: boolean;
  onReviewed: () => void;
}): JSX.Element {
  const action = useActionState();
  const [note, setNote] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});

  const corrections = useAsyncData(
    () => discoveryService.listCorrections(organizationId, candidate.prospectId),
    [organizationId, candidate.prospectId],
  );

  const correctionsPayload = (): Record<string, string> | undefined => {
    const entries = Object.entries(edits).filter(([, value]) => value.trim().length > 0);
    if (entries.length === 0) return undefined;
    return Object.fromEntries(entries.map(([key, value]) => [key, value.trim()]));
  };

  const submit = async (reviewStatusValue: 'ACCEPTED' | 'DISCARDED'): Promise<void> => {
    await action.run(async () => {
      const result = await discoveryService.review(organizationId, campaignId, candidate.prospectId, {
        reviewStatus: reviewStatusValue,
        note: note.trim() || undefined,
        corrections: correctionsPayload(),
        correctionReason: correctionReason.trim() || undefined,
      });
      return result.correctionId
        ? 'Revisión guardada con corrección registrada en el historial.'
        : 'Revisión guardada.';
    });
  };

  return (
    <section className="card space-y-4">
      <header>
        <h3 className="text-lg font-semibold text-slate-900">{candidate.prospect.companyName}</h3>
        <p className="text-xs text-slate-500">
          Candidato de {candidate.discoveryProvider ?? 'proveedor desconocido'} · consulta{' '}
          {formatDateTime(candidate.retrievedAt)}
        </p>
      </header>

      <dl className="grid grid-cols-2 gap-2 text-sm">
        {[
          ['Dominio', candidate.prospect.domain],
          ['Sitio web', candidate.prospect.website],
          ['Sector', candidate.prospect.industry],
          ['Ciudad', candidate.prospect.city],
          ['País', candidate.prospect.country],
          ['Estado de revisión', candidate.reviewStatus],
        ].map(([label, value]) => (
          <div key={label as string}>
            <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
            <dd className="text-slate-800">{value ?? '—'}</dd>
          </div>
        ))}
      </dl>

      {candidate.reviewNote && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{candidate.reviewNote}</p>
      )}

      <div>
        <h4 className="text-sm font-semibold text-slate-800">Fuentes y evidencias</h4>
        {candidate.prospect.sources && candidate.prospect.sources.length > 0 ? (
          <ul className="mt-1 space-y-1 text-sm">
            {candidate.prospect.sources.map((source) => (
              <li key={source.id}>
                <a className="text-brand-600 underline" href={source.url} target="_blank" rel="noreferrer noopener">
                  {source.url}
                </a>
                <span className="text-xs text-slate-500">
                  {' '}· {source.providerId ?? 'origen'} · {formatDateTime(source.accessedAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">
            Sin URL de origen registrada; el proveedor no aportó una fuente consultable.
          </p>
        )}
      </div>

      <div>
        <h4 className="text-sm font-semibold text-slate-800">Historial de correcciones</h4>
        {corrections.loading && <p className="text-xs text-slate-500">Cargando…</p>}
        {corrections.error && <p className="text-xs text-rose-600">{corrections.error}</p>}
        {corrections.data && corrections.data.length === 0 && (
          <p className="text-sm text-slate-500">Sin correcciones manuales.</p>
        )}
        <ul className="mt-1 space-y-2 text-xs">
          {corrections.data?.map((correction) => (
            <li key={correction.id} className="rounded-lg bg-slate-50 p-2 text-slate-700">
              <p className="font-medium">
                {formatDateTime(correction.createdAt)} · {correction.user?.email ?? 'usuario eliminado'}
              </p>
              <ul>
                {correction.changes.map((change) => (
                  <li key={change.field}>
                    {change.field}: <span className="text-slate-500">{String(change.previousValue ?? '—')}</span> →{' '}
                    <span>{String(change.newValue ?? '—')}</span>
                  </li>
                ))}
              </ul>
              {correction.reason && <p className="italic">Motivo: {correction.reason}</p>}
            </li>
          ))}
        </ul>
      </div>

      {canReview ? (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <h4 className="text-sm font-semibold text-slate-800">Editar datos (se registra en el historial)</h4>
          <div className="grid gap-2 md:grid-cols-2">
            {EDITABLE_FIELDS.map((field) => (
              <div key={field.name}>
                <label htmlFor={`edit-${field.name}`} className="label">
                  {field.label}
                </label>
                <input
                  id={`edit-${field.name}`}
                  className="input"
                  placeholder={String(
                    (candidate.prospect as unknown as Record<string, unknown>)[field.name] ?? '',
                  )}
                  value={edits[field.name] ?? ''}
                  onChange={(event) => setEdits((current) => ({ ...current, [field.name]: event.target.value }))}
                />
              </div>
            ))}
          </div>
          <div>
            <label htmlFor="correction-reason" className="label">
              Motivo de la corrección (opcional)
            </label>
            <input
              id="correction-reason"
              className="input"
              value={correctionReason}
              onChange={(event) => setCorrectionReason(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="review-note" className="label">
              Nota de revisión (opcional)
            </label>
            <input
              id="review-note"
              className="input"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>

          {action.error && <Feedback variant="error">{action.error}</Feedback>}
          {action.success && (
            <Feedback variant="success" onDismiss={() => action.setSuccess(null)}>
              {action.success}
            </Feedback>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={action.pending}
              onClick={() => void submit('ACCEPTED')}
            >
              Aceptar
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={action.pending}
              onClick={() => void submit('DISCARDED')}
            >
              Descartar
            </button>
          </div>
          {action.success && (
            <button type="button" className="btn-secondary" onClick={onReviewed}>
              Continuar con otro candidato
            </button>
          )}
        </div>
      ) : (
        <Feedback variant="info">Tu rol permite consultar, pero no revisar candidatos (se requiere researcher o superior).</Feedback>
      )}
    </section>
  );
}
