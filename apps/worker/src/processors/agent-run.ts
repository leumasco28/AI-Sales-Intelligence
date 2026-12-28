import { executeAgent } from '@ai-sales/agents';
import { createAiProvider } from '@ai-sales/ai-core';
import { prisma } from '@ai-sales/database';
import type { Job } from 'bullmq';
import type { RunAgentJobData } from '../jobs/types.js';

/**
 * Procesa una ejecución de agente:
 *  1. Marca el AgentRun como RUNNING.
 *  2. Ejecuta el agente con el proveedor configurado.
 *  3. Guarda salida, modelo y consumo de tokens, o el error.
 * Toda ejecución queda registrada (requisito de la especificación).
 */
export async function processRunAgent(job: Job<RunAgentJobData>): Promise<void> {
  const { agentRunId, agentType, input, organizationId } = job.data;

  const run = await prisma.agentRun.findFirst({
    where: { id: agentRunId, organizationId },
  });
  if (!run) throw new Error(`AgentRun ${agentRunId} no existe en la organización indicada`);

  await prisma.agentRun.update({
    where: { id: run.id },
    data: { status: 'RUNNING', startedAt: new Date() },
  });

  const provider = createAiProvider({
    provider: (process.env.AI_PROVIDER as 'mock' | 'ollama' | 'openrouter' | undefined) ?? 'mock',
    model: process.env.AI_MODEL,
    baseUrl: process.env.OLLAMA_BASE_URL,
    apiKey: process.env.OPENROUTER_API_KEY,
  });

  try {
    const result = await executeAgent(provider, agentType, input);

    await prisma.agentRun.update({
      where: { id: run.id },
      data: {
        status: 'SUCCEEDED',
        outputData: result.output as object,
        modelProvider: result.provider,
        modelName: result.model,
        finishedAt: new Date(),
      },
    });
  } catch (error) {
    await prisma.agentRun.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        errorMessage: error instanceof Error ? error.message.slice(0, 4000) : 'Error desconocido',
        finishedAt: new Date(),
      },
    });
    throw error;
  }
}
