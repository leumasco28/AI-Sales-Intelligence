import { request } from './api';
import { buildQuery } from '../lib/query';
import type { CampaignProspectLink, DiscoveryRun, Paginated, Prospect, ProspectCorrection } from '../types';

export interface CreateRunInput {
  providers?: string[];
  csv?: string;
  idempotencyKey: string;
}

export interface ReviewInput {
  reviewStatus: 'ACCEPTED' | 'DISCARDED';
  note?: string;
  corrections?: Record<string, unknown>;
  correctionReason?: string;
}

export const discoveryService = {
  createRun(organizationId: string, campaignId: string, input: CreateRunInput) {
    return request<{ id: string; status: string }>(
      `/organizations/${organizationId}/campaigns/${campaignId}/discovery-runs`,
      { method: 'POST', body: input },
    );
  },

  listRuns(organizationId: string, campaignId: string, page = 1, pageSize = 10) {
    return request<Paginated<DiscoveryRun>>(
      `/organizations/${organizationId}/campaigns/${campaignId}/discovery-runs${buildQuery({ page, pageSize })}`,
    );
  },

  getRun(organizationId: string, runId: string) {
    return request<DiscoveryRun>(`/organizations/${organizationId}/discovery-runs/${runId}`);
  },

  getRunStats(organizationId: string, runId: string) {
    return request<DiscoveryRun>(`/organizations/${organizationId}/discovery-runs/${runId}/stats`);
  },

  getRunResults(organizationId: string, runId: string, page = 1, pageSize = 20) {
    return request<Paginated<CampaignProspectLink>>(
      `/organizations/${organizationId}/discovery-runs/${runId}/results${buildQuery({ page, pageSize })}`,
    );
  },

  cancelRun(organizationId: string, runId: string) {
    return request<{ status: string; cancelRequested: boolean }>(
      `/organizations/${organizationId}/discovery-runs/${runId}/cancel`,
      { method: 'POST' },
    );
  },

  listCampaignProspects(
    organizationId: string,
    campaignId: string,
    filters: { reviewStatus?: string; discoveryRunId?: string; page?: number; pageSize?: number } = {},
  ) {
    return request<Paginated<CampaignProspectLink>>(
      `/organizations/${organizationId}/campaigns/${campaignId}/prospects${buildQuery({ ...filters })}`,
    );
  },

  review(organizationId: string, campaignId: string, prospectId: string, input: ReviewInput) {
    return request<{ reviewStatus: string; correctionId: string | null }>(
      `/organizations/${organizationId}/campaigns/${campaignId}/prospects/${prospectId}/review`,
      { method: 'PATCH', body: input },
    );
  },

  /** Historial de correcciones: se lee del detalle del prospecto (activities/corrections). */
  async listCorrections(organizationId: string, prospectId: string): Promise<ProspectCorrection[]> {
    const detail = await request<Prospect & { corrections?: ProspectCorrection[] }>(
      `/organizations/${organizationId}/prospects/${prospectId}`,
    );
    return detail.corrections ?? [];
  },
};
