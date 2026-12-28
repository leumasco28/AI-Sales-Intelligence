import { z } from 'zod';

export const approvalDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  comment: z.string().max(2000).optional(),
});

export type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;
