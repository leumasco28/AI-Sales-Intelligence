import { BASE_SYSTEM_PROMPT, parseAiJson, type AiProvider } from '@ai-sales/ai-core';
import {
  qualificationInputSchema,
  qualificationOutputSchema,
  type QualificationInput,
  type QualificationOutput,
} from '../contracts.js';

/**
 * Agente de calificación: puntúa un prospecto de 0 a 100 con justificación por criterio.
 */
export async function runQualificationAgent(
  provider: AiProvider,
  input: QualificationInput,
): Promise<QualificationOutput> {
  const data = qualificationInputSchema.parse(input);

  const response = await provider.complete({
    responseFormat: 'json',
    temperature: 0.1,
    messages: [
      { role: 'system', content: BASE_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          'Califica el siguiente prospecto frente al perfil comercial.',
          'Devuelve JSON con: score (0-100), rationale, criteria[{name, score, justification}], priority (LOW|MEDIUM|HIGH).',
          '',
          `Perfil comercial: ${JSON.stringify(data.businessProfile)}`,
          `Prospecto: ${JSON.stringify(data.prospect)}`,
          `Investigación: ${JSON.stringify(data.research)}`,
        ].join('\n'),
      },
    ],
  });

  const result = parseAiJson(qualificationOutputSchema, response.text);
  // La puntuación global nunca puede superar los límites del esquema.
  return { ...result, score: Math.max(0, Math.min(100, Math.round(result.score))) };
}
