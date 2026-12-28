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

export interface CompletionUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface CompletionResponse {
  text: string;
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
  provider: 'mock' | 'ollama' | 'openrouter' | 'freellmapi';
  model?: string;
  baseUrl?: string;
  apiKey?: string;
}
