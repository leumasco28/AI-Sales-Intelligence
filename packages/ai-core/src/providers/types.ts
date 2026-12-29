export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Si se pide JSON estructurado, el proveedor debe respetar `responseFormat`. */
  responseFormat?: 'text' | 'json';
}

/**
 * Métricas de uso de una llamada al modelo.
 * Todos los valores son opcionales/null: un dato desconocido se conserva como null
 * y NUNCA se inventa ni se estima.
 */
export interface CompletionUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  /** Suma de entrada y salida cuando ambos existen; null si falta alguno. */
  totalTokens: number | null;
  /** true solo si el proveedor aportó al menos una métrica real. */
  usageAvailable: boolean;
}

/** Construye las métricas sin inventar valores ausentes. */
export function buildUsage(inputTokens: number | null, outputTokens: number | null): CompletionUsage {
  const hasInput = typeof inputTokens === 'number';
  const hasOutput = typeof outputTokens === 'number';
  return {
    inputTokens: hasInput ? inputTokens : null,
    outputTokens: hasOutput ? outputTokens : null,
    totalTokens: hasInput && hasOutput ? (inputTokens as number) + (outputTokens as number) : null,
    usageAvailable: hasInput || hasOutput,
  };
}

export interface CompletionResponse {
  text: string;
  /** Proveedor que respondió (identidad propia, p. ej. 'openrouter' o 'freellmapi'). */
  provider: string;
  model: string;
  usage: CompletionUsage;
}

/**
 * Contrato único que implementan todos los proveedores de IA.
 * La lógica comercial nunca conoce el proveedor concreto.
 */
export interface AiProvider {
  readonly id: string;
  readonly model: string;
  complete(request: CompletionRequest): Promise<CompletionResponse>;
}

export interface AiProviderConfig {
  provider: 'mock' | 'ollama' | 'openrouter' | 'freellmapi' | 'openai-compatible';
  model?: string;
  baseUrl?: string;
  apiKey?: string;
}
