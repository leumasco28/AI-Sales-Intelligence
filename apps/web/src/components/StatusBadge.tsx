const STYLES: Record<string, string> = {
  // Estados de prospecto
  NEW: 'bg-slate-100 text-slate-700',
  RESEARCHING: 'bg-sky-100 text-sky-700',
  RESEARCHED: 'bg-cyan-100 text-cyan-700',
  QUALIFIED: 'bg-violet-100 text-violet-700',
  MESSAGE_PREPARED: 'bg-amber-100 text-amber-700',
  PENDING_APPROVAL: 'bg-orange-100 text-orange-700',
  APPROVED: 'bg-emerald-100 text-emerald-700',
  REJECTED: 'bg-rose-100 text-rose-700',
  // Estados de campaña
  DRAFT: 'bg-slate-100 text-slate-700',
  READY: 'bg-sky-100 text-sky-700',
  RUNNING: 'bg-emerald-100 text-emerald-700',
  PAUSED: 'bg-amber-100 text-amber-700',
  COMPLETED: 'bg-indigo-100 text-indigo-700',
  // Organización
  ACTIVE: 'bg-emerald-100 text-emerald-700',
  SUSPENDED: 'bg-rose-100 text-rose-700',
};

export function StatusBadge({ status }: { status: string }): JSX.Element {
  return (
    <span className={`badge ${STYLES[status] ?? 'bg-slate-100 text-slate-700'}`}>
      {status.replaceAll('_', ' ')}
    </span>
  );
}
