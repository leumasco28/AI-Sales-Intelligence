/** Nombres de colas y de trabajos compartidos entre API y worker. */

export const QUEUES = {
  AGENT_RUNS: 'agent-runs',
  RESEARCH: 'research',
  EMAIL: 'email',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const JOBS = {
  RUN_AGENT: 'run-agent',
} as const;

export interface RunAgentJobData {
  organizationId: string;
  agentRunId: string;
  agentType: 'DISCOVERY' | 'RESEARCH' | 'QUALIFICATION' | 'STRATEGY';
  input: unknown;
}
