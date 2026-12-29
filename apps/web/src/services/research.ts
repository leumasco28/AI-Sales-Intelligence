import { request } from './api';
import type { Paginated } from '../types';

/** Cliente de los endpoints de investigación y evaluación (Sprint 03/04). */

export interface ResearchRunSummary {
  id: string;
  status: string;
  providers: string[];
  attempts: number;
  sourcesCount: number;
  findingsCount: number;
  missingCount: number;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  cancelRequestedAt: string | null;
}

export interface ResearchFindingItem {
  id: string;
  category: string;
  claim: string;
  kind: 'SOURCE_REPORTED' | 'AI_INTERPRETATION' | 'MISSING' | 'HYPOTHESIS' | 'VERIFIED_FACT';
  confidence: number;
  reviewStatus: string;
  verificationStatus: string;
  evidenceQuote: string | null;
  rationale: string | null;
  source: { id: string; url: string; providerId: string | null; accessedAt: string } | null;
  evidence: Array<{ id: string; quote: string | null; source: { id: string; url: string } | null }>;
  reviewer: { id: string; email: string } | null;
}

export interface AssessmentCriterionView {
  key: string;
  name: string;
  weight: number;
  score: number | null;
  weightedScore: number | null;
  justification: string;
  evidenceIds: string[];
  uncertainty: string | null;
}

export interface AssessmentItem {
  id: string;
  businessProfileId: string;
  businessProfile: { id: string; name: string };
  researchRunId: string | null;
  rubricId: string;
  rubricVersion: number;
  status: string;
  fitLevel: string | null;
  score: number | null;
  confidence: number | null;
  rationale: string | null;
  criteria: AssessmentCriterionView[] | null;
  recommendedProducts: string[] | null;
  missingInfo: string[] | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface RubricRow {
  id: string;
  businessProfileId: string;
  name: string;
  version: number;
  active: boolean;
  criteria: Array<{ key: string; name: string; type: string; weight: number; required?: boolean }>;
}

export const researchApi = {
  listProspectRuns: (organizationId: string, prospectId: string) =>
    request<Paginated<ResearchRunSummary>>(`/organizations/${organizationId}/prospects/${prospectId}/research-runs`),

  createRun: (organizationId: string, prospectId: string, body: { providers: string[]; notes?: string; idempotencyKey?: string }) =>
    request<ResearchRunSummary & { queued?: boolean; replayed?: boolean }>(
      `/organizations/${organizationId}/prospects/${prospectId}/research-runs`,
      { method: 'POST', body },
    ),

  getRun: (organizationId: string, runId: string) =>
    request<ResearchRunSummary>(`/organizations/${organizationId}/research-runs/${runId}`),

  getStats: (organizationId: string, runId: string) =>
    request<Record<string, unknown>>(`/organizations/${organizationId}/research-runs/${runId}/stats`),

  listFindings: (organizationId: string, runId: string) =>
    request<Paginated<ResearchFindingItem>>(`/organizations/${organizationId}/research-runs/${runId}/findings`),

  getReport: (organizationId: string, runId: string) =>
    request<{ summary: string | null; confidence: number | null; missingInfo: unknown }>(
      `/organizations/${organizationId}/research-runs/${runId}/report`,
    ),

  cancelRun: (organizationId: string, runId: string) =>
    request<{ status: string }>(`/organizations/${organizationId}/research-runs/${runId}/cancel`, { method: 'POST' }),

  reviewFinding: (
    organizationId: string,
    findingId: string,
    body: { decision: 'ACCEPTED' | 'REJECTED' | 'CORRECTED'; note?: string; corrections?: Record<string, unknown>; correctionReason?: string; verificationMethod?: string },
  ) =>
    request<{ findingId: string; reviewStatus: string; verificationStatus: string }>(
      `/organizations/${organizationId}/research-findings/${findingId}/review`,
      { method: 'PATCH', body },
    ),

  findingHistory: (organizationId: string, findingId: string) =>
    request<{ items: Array<{ id: string; changes: unknown; reason: string | null; createdAt: string; user: { email: string } | null }> }>(
      `/organizations/${organizationId}/research-findings/${findingId}/history`,
    ),

  listAssessments: (organizationId: string, prospectId: string) =>
    request<{ items: AssessmentItem[] }>(`/organizations/${organizationId}/prospects/${prospectId}/assessments`),

  listRubrics: (organizationId: string, businessProfileId: string) =>
    request<{ items: RubricRow[] }>(`/organizations/${organizationId}/rubrics?businessProfileId=${encodeURIComponent(businessProfileId)}`),

  createRubric: (
    organizationId: string,
    body: {
      businessProfileId: string;
      name: string;
      criteria: Array<{ key: string; name: string; type: string; weight: number; required?: boolean; description?: string | null }>;
    },
  ) => request<{ id: string; version: number }>(`/organizations/${organizationId}/rubrics`, { method: 'POST', body }),

  createAssessment: (
    organizationId: string,
    prospectId: string,
    body: {
      businessProfileId: string;
      researchRunId?: string | null;
      proposal: {
        criteria: Array<{ criterionKey: string; score: number | null; justification: string; evidenceIds: string[] }>;
        rationale: string;
        missingInfo: string[];
        recommendedProductIds: string[];
        confidence: number | null;
      };
    },
  ) =>
    request<{ id: string; score: number | null; fitLevel: string; rubricVersion: number }>(
      `/organizations/${organizationId}/prospects/${prospectId}/assessments`,
      { method: 'POST', body },
    ),

  reviewAssessment: (organizationId: string, assessmentId: string, body: { decision: 'APPROVED' | 'REJECTED'; note?: string }) =>
    request<{ id: string; status: string }>(`/organizations/${organizationId}/assessments/${assessmentId}/review`, {
      method: 'PATCH',
      body,
    }),
};
