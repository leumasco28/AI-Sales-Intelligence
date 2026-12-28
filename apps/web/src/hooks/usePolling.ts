import { useEffect, useRef, useState } from 'react';

/**
 * Ejecuta `callback` cada `intervalMs` mientras `active` sea true.
 * El callback se guarda en un ref para no reiniciar el intervalo en cada render.
 */
export function usePolling(callback: () => void, intervalMs: number, active: boolean): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => callbackRef.current(), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, active]);
}

/** Estado de un formulario de acción (evita mensajes de error/éxito dispersos). */
export function useActionState(): {
  pending: boolean;
  error: string | null;
  success: string | null;
  run: (action: () => Promise<string | void>, successMessage?: string) => Promise<void>;
  setError: (value: string | null) => void;
  setSuccess: (value: string | null) => void;
} {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const run = async (action: () => Promise<string | void>, successMessage?: string): Promise<void> => {
    setPending(true);
    setError(null);
    setSuccess(null);
    try {
      const message = await action();
      if (message ?? successMessage) setSuccess(message ?? successMessage ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    } finally {
      setPending(false);
    }
  };

  return { pending, error, success, run, setError, setSuccess };
}
