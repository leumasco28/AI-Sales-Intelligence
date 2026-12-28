import type { AiProvider } from '@ai-sales/ai-core';
import type { AgentType } from '../contracts.js';
import {
  researchAgentInputSchema,
  researchExtractionOutputSchema,
  qualificationInputSchema,
  qualificationOutputSchema,
  strategyInputSchema,
  strategyOutputSchema,
} from '../contracts.js';
import { runResearchAgent } from '../research/index.js';
import { runQualificationAgent } from '../qualification/index.js';
import { runStrategyAgent } from '../strategy/index.js';

export interface OrchestrationResult {
  agentType: AgentType;
  provider: string;
  model: string;
  output: unknown;
}

/**
 * Orquestador inicial: ejecuta un agente y valida su salida.
 * Las tareas largas se invocan desde workers, nunca desde el hilo HTTP.
 */
export async function executeAgent(
  provider: AiProvider,
  agentType: AgentType,
  input: unknown,
): Promise<OrchestrationResult> {
  switch (agentType) {
    case 'RESEARCH': {
      const parsed = researchAgentInputSchema.parse(input);
      const output = researchExtractionOutputSchema.parse(await runResearchAgent(provider, parsed));
      return { agentType, provider: provider.id, model: provider.model, output };
    }
    case 'QUALIFICATION': {
      const parsed = qualificationInputSchema.parse(input);
      const output = qualificationOutputSchema.parse(await runQualificationAgent(provider, parsed));
      return { agentType, provider: provider.id, model: provider.model, output };
    }
    case 'STRATEGY': {
      const parsed = strategyInputSchema.parse(input);
      const output = strategyOutputSchema.parse(await runStrategyAgent(provider, parsed));
      return { agentType, provider: provider.id, model: provider.model, output };
    }
    case 'DISCOVERY':
    default:
      // Discovery requiere un proveedor de búsqueda externo: se implementa en la siguiente fase.
      throw new Error(`El agente ${agentType} aún no está implementado`);
  }
}
