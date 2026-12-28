/**
 * Flujos de trabajo de negocio.
 * Incluye la definición compartida de colas (BullMQ) usada por API y worker.
 */
export * from './queue.js';
export * from './research/orchestrator.js';

export const WORKFLOWS_PACKAGE_VERSION = '0.1.0';
