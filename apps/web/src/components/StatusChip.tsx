import { statusLabel, TONE_CLASSES, type StatusLabel } from '../lib/format';

interface StatusChipProps {
  status: string | null | undefined;
  labels: Record<string, StatusLabel>;
}

/** Chip de estado: solo traduce el nombre del backend a etiqueta y color. */
export function StatusChip({ status, labels }: StatusChipProps): JSX.Element {
  const { label, tone } = statusLabel(labels, status);
  return <span className={`badge ${TONE_CLASSES[tone]}`}>{label}</span>;
}
