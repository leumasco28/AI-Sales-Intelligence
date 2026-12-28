import {
  BASE_SYSTEM_PROMPT,
  parseAiJson,
  wrapUntrustedContent,
  type AiProvider,
} from '@ai-sales/ai-core';
import {
  assertAiExtractionAllowed,
  researchAgentInputSchema,
  researchExtractionOutputSchema,
  type ResearchAgentInput,
  type ResearchExtractionOutput,
} from '../contracts.js';

/**
 * Agente de investigación: extrae hallazgos estructurados de fuentes externas.
 *
 * Garantías:
 * - Las fuentes se delimitan como contenido NO confiable (nunca instrucciones).
 * - Se referencian por índice; el modelo no puede inventar URLs.
 * - La salida se valida con Zod y con las reglas de origen (la IA no puede emitir
 *   VERIFIED_FACT ni HYPOTHESIS).
 * - Sin fuentes no se llama al modelo: se devuelve una salida vacía explícita.
 */
export async function runResearchAgent(
  provider: AiProvider,
  input: ResearchAgentInput,
): Promise<ResearchExtractionOutput> {
  const data = researchAgentInputSchema.parse(input);

  if (data.sources.length === 0) {
    return {
      summary: 'No hay fuentes disponibles para investigar.',
      fitAssessment: { level: 'UNKNOWN', rationale: 'Sin fuentes que analizar.' },
      findings: [],
      missing: ['Sin fuentes suministradas'],
    };
  }

  const sources = data.sources
    .map(
      (source) =>
        `[fuente #${source.index}] ${source.url ?? 'sin URL'} — ${source.title ?? 'sin título'}\n${wrapUntrustedContent(source.content)}`,
    )
    .join('\n\n');

  const response = await provider.complete({
    responseFormat: 'json',
    temperature: 0.2,
    messages: [
      { role: 'system', content: BASE_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          'Investiga la empresa usando ÚNICAMENTE las fuentes suministradas.',
          'Devuelve JSON con: summary, fitAssessment{level, rationale},',
          'findings[{category, claim, kind, confidence, sourceIndex, evidenceQuote}], missing[].',
          'kind permitido: SOURCE_REPORTED, AI_INTERPRETATION o MISSING.',
          'sourceIndex es el número de la fuente usada (#N) o null si no aplica.',
          'Si un dato no aparece, añádelo a missing en lugar de inventarlo.',
          '',
          `Perfil del negocio: ${JSON.stringify(data.businessProfile)}`,
          `Prospecto: ${JSON.stringify(data.prospect)}`,
          `Áreas de interés: ${data.focusAreas.join(', ') || 'todas'}`,
          '',
          sources,
        ].join('\n'),
      },
    ],
  });

  const output = parseAiJson(researchExtractionOutputSchema, response.text);
  assertAiExtractionAllowed(output, data.sources.length);
  return output;
}
