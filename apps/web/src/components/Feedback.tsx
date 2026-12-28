import type { ReactNode } from 'react';

type Variant = 'error' | 'success' | 'info';

const CLASSES: Record<Variant, string> = {
  error: 'bg-rose-50 text-rose-700 border-rose-200',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  info: 'bg-sky-50 text-sky-700 border-sky-200',
};

interface FeedbackProps {
  variant?: Variant;
  children: ReactNode;
  onDismiss?: () => void;
}

/** Mensaje de resultado de una operación (error de API, éxito o información). */
export function Feedback({ variant = 'info', children, onDismiss }: FeedbackProps): JSX.Element {
  return (
    <div role={variant === 'error' ? 'alert' : 'status'} className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${CLASSES[variant]}`}>
      <div>{children}</div>
      {onDismiss && (
        <button type="button" className="text-xs font-medium underline" onClick={onDismiss} aria-label="Cerrar mensaje">
          Cerrar
        </button>
      )}
    </div>
  );
}
