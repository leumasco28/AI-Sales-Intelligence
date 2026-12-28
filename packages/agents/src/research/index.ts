import {
  BASE_SYSTEM_PROMPT,
  parseAiJson,
  wrapUntrustedContent,
  type AiProvider,
} from '@ai-sales/ai-core';
import {
  researchInputSchema,
  researchOutputSchema,
  type ResearchInput,
  type ResearchOutput,
} from '../contracts.js';

/**
 * Agente de investigación: resume fuentes externas en un perfil estructurado.
 * Las fuentes se tratan como contenido no confiable y la salida se valida.
 */
export async function runResearchAgent(
  provider: AiProvider,
  input: ResearchInput,
): Promise<ResearchOutput> {
  const data = researchInputSchema.parse(input);

  const sources = data.availableSources
    .map((source) => `${source.url}\n${wrapUntrustedContent(source.content)}`)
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
          'Devuelve JSON con: companyProfile, economicActivity, productsAndServices[],',
          'potentialNeeds[], evidence[{claim, sourceUrl}], notFound[].',
          'Si un dato no aparece, agrégalo a notFound en lugar de inventarlo.',
          '',
          sources,
        ].join('\n'),
      },
    ],
  });

  return parseAiJson(researchOutputSchema, response.text);
}
