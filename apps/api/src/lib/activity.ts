import type { Prisma } from '@ai-sales/database';

type ActivityClient = Pick<Prisma.TransactionClient, 'activity'>;

export interface RecordActivityInput {
  organizationId: string;
  activityType: Prisma.ActivityCreateInput['activityType'];
  userId?: string | null;
  prospectId?: string | null;
  description?: string;
  metadata?: Prisma.InputJsonValue;
}

/** Registra una actividad de negocio. Nunca lanza: la auditoría no debe romper la operación. */
export async function recordActivity(client: ActivityClient, input: RecordActivityInput): Promise<void> {
  try {
    await client.activity.create({
      data: {
        organizationId: input.organizationId,
        activityType: input.activityType,
        userId: input.userId ?? null,
        prospectId: input.prospectId ?? null,
        description: input.description,
        metadata: input.metadata,
      },
    });
  } catch {
    // Se ignora deliberadamente para no afectar la transacción principal.
  }
}
