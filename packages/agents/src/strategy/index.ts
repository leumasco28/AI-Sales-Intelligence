import { BASE_SYSTEM_PROMPT, parseAiJson, type AiProvider } from '@ai-sales/ai-core';
import {
  strategyInputSchema,
  strategyOutputSchema,
  type StrategyInput,
  type StrategyOutput,
} from '../contracts.js';

/**
 * Agente de estrategia: propone argumento comercial y mensaje.
 * El mensaje NUNCA se envía: queda pendiente de aprobación humana.
 */
export async function runStrategyAgent(
  provider: AiProvider,
  input: StrategyInput,
): Promise<StrategyOutput> {
  const data = strategyInputSchema.parse(input);

  const response = await provider.complete({
    responseFormat: 'json',
    temperature: 0.4,
    messages: [
      { role: 'system', content: BASE_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          'Prepara una propuesta y un mensaje breve y personalizado para este prospecto.',
          'Devuelve JSON con: salesArgument, proposal, suggestedMessage, recommendedChannel',
          '(EMAIL|PHONE|LINKEDIN|WHATSAPP|OTHER), requiresConfirmation[].',
          'No afirmes datos que no estén respaldados; lo dudoso va en requiresConfirmation.',
          '',
          `Perfil comercial: ${JSON.stringify(data.businessProfile)}`,
          `Prospecto: ${JSON.stringify(data.prospect)}`,
          `Calificación: ${JSON.stringify(data.qualification)}`,
          `Catálogo: ${JSON.stringify(data.products)}`,
        ].join('\n'),
      },
    ],
  });

  return parseAiJson(strategyOutputSchema, response.text);
}
