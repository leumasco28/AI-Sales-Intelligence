import {
  ResearchProviderError,
  type ResearchContext,
  type ResearchSourceInput,
  type ResearchSourceProvider,
} from './types.js';

/** Límite del contrato compartido para notas manuales (createResearchRunSchema). */
export const MANUAL_NOTE_MAX_CHARS = 20_000;

/**
 * Notas escritas por una persona: la fuente más simple y siempre disponible.
 * Produce UNA sola fuente MANUAL_NOTE sin URL, acotada al máximo del contrato.
 */
export class ManualNotesProvider implements ResearchSourceProvider {
  readonly id = 'manual';
  readonly requiresApiKey = false;
  readonly enabledByDefault = true;

  isConfigured(ctx: ResearchContext): boolean {
    return (ctx.inputs.notes ?? '').trim().length > 0;
  }

  async collect(ctx: ResearchContext): Promise<ResearchSourceInput[]> {
    if (!this.isConfigured(ctx)) {
      throw new ResearchProviderError('El proveedor manual requiere notas', this.id);
    }
    if (ctx.config.maxSources < 1) return [];

    const notes = (ctx.inputs.notes ?? '').trim();
    const truncated = notes.length > MANUAL_NOTE_MAX_CHARS;

    return [
      {
        kind: 'MANUAL_NOTE',
        url: null,
        title: `Notas manuales: ${ctx.prospect.companyName}`,
        content: truncated ? notes.slice(0, MANUAL_NOTE_MAX_CHARS) : notes,
        retrievedAt: new Date().toISOString(),
        providerId: this.id,
        metadata: { origin: 'manual_notes', truncated, originalLength: notes.length },
      },
    ];
  }
}
