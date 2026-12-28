/** Utilidades puras de presentación (probadas sin React ni DOM). */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface StatusLabel {
  label: string;
  tone: Tone;
}

/** Estados de campaña: los mismos nombres del backend, traducidos solo para mostrar. */
export const CAMPAIGN_STATUS_LABELS: Record<string, StatusLabel> = {
  DRAFT: { label: 'Borrador', tone: 'neutral' },
  READY: { label: 'Lista', tone: 'info' },
  RUNNING: { label: 'En ejecución', tone: 'success' },
  PAUSED: { label: 'Pausada', tone: 'warning' },
  COMPLETED: { label: 'Completada o archivada', tone: 'neutral' },
};

/** Estados de DiscoveryRun (misma nomenclatura que Prisma, API, BullMQ y worker). */
export const DISCOVERY_STATUS_LABELS: Record<string, StatusLabel> = {
  PENDING: { label: 'En cola', tone: 'neutral' },
  RUNNING: { label: 'Procesando', tone: 'info' },
  SUCCEEDED: { label: 'Completada', tone: 'success' },
  PARTIAL: { label: 'Parcial (algún proveedor falló)', tone: 'warning' },
  FAILED: { label: 'Fallida', tone: 'danger' },
  CANCELLED: { label: 'Cancelada', tone: 'neutral' },
};

export const REVIEW_STATUS_LABELS: Record<string, StatusLabel> = {
  PENDING: { label: 'Pendiente de revisión', tone: 'warning' },
  ACCEPTED: { label: 'Aceptado', tone: 'success' },
  DISCARDED: { label: 'Descartado', tone: 'neutral' },
};

export const PROVIDER_LABELS: Record<string, string> = {
  mock: 'Simulado (mock)',
  csv: 'Importación CSV',
  'http-search': 'Búsqueda HTTP (no configurado)',
  'http-directory': 'Directorio HTTP (no configurado)',
};

export function statusLabel(map: Record<string, StatusLabel>, status: string | null | undefined): StatusLabel {
  return (status && map[status]) || { label: status ?? 'Desconocido', tone: 'neutral' };
}

export const TONE_CLASSES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  info: 'bg-sky-100 text-sky-700',
  success: 'bg-emerald-100 text-emerald-700',
  warning: 'bg-amber-100 text-amber-800',
  danger: 'bg-rose-100 text-rose-700',
};

/** Fecha legible en es-CO; devuelve un guion si no hay valor válido. */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-CO');
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('es-CO');
}

/** Duración corta a partir de milisegundos: 850 ms, 12 s, 3 min. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}

/**
 * Lee las estadísticas por proveedor guardadas en `providerStats`.
 * El backend guarda JSON arbitrario: se valida la forma antes de usarla.
 */
export interface ProviderStatView {
  providerId: string;
  found: number;
  durationMs: number;
  error: string | null;
}

export function parseProviderStats(value: unknown): ProviderStatView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    if (typeof row.providerId !== 'string') return [];
    return [{
      providerId: row.providerId,
      found: typeof row.found === 'number' ? row.found : 0,
      durationMs: typeof row.durationMs === 'number' ? row.durationMs : 0,
      error: typeof row.error === 'string' ? row.error : null,
    }];
  });
}

/** ¿La ejecución sigue en curso? Controla el refresco automático. */
export function isRunActive(status: string | null | undefined): boolean {
  return status === 'PENDING' || status === 'RUNNING';
}

/** Texto de "posible duplicado" que el worker deja en la nota de revisión. */
export function possibleDuplicateFromNote(note: string | null | undefined): boolean {
  return Boolean(note && /duplicad|coincide por nombre/i.test(note));
}

export function summarizeCounts(run: {
  foundCount?: number;
  createdCount?: number;
  enrichedCount?: number;
  duplicateCount?: number;
  invalidCount?: number;
}): string {
  return [
    `${run.foundCount ?? 0} encontrados`,
    `${run.createdCount ?? 0} nuevos`,
    `${run.enrichedCount ?? 0} enriquecidos`,
    `${run.duplicateCount ?? 0} duplicados`,
    `${run.invalidCount ?? 0} descartados`,
  ].join(' · ');
}
