import { request } from './api';
import { buildQuery } from '../lib/query';
import type { Campaign, Paginated } from '../types';

export interface CampaignListFilters {
  status?: string;
  businessProfileId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface CampaignPayload {
  businessProfileId?: string;
  name?: string;
  objective?: string;
  targetIndustries?: string[];
  targetLocations?: Array<{ country: string; city?: string }>;
  customerProfile?: Record<string, unknown> | null;
  productIds?: string[];
  searchConfig?: Record<string, unknown> | null;
  limits?: Record<string, unknown> | null;
}

export const campaignsService = {
  list(organizationId: string, filters: CampaignListFilters = {}) {
    return request<Paginated<Campaign>>(
      `/organizations/${organizationId}/campaigns${buildQuery({ ...filters })}`,
    );
  },

  get(organizationId: string, campaignId: string) {
    return request<Campaign>(`/organizations/${organizationId}/campaigns/${campaignId}`);
  },

  create(organizationId: string, payload: CampaignPayload & { businessProfileId: string; name: string }) {
    return request<Campaign>(`/organizations/${organizationId}/campaigns`, {
      method: 'POST',
      body: payload,
    });
  },

  update(organizationId: string, campaignId: string, payload: CampaignPayload) {
    return request<Campaign>(`/organizations/${organizationId}/campaigns/${campaignId}`, {
      method: 'PATCH',
      body: payload,
    });
  },

  changeStatus(organizationId: string, campaignId: string, status: string) {
    return request<Campaign>(`/organizations/${organizationId}/campaigns/${campaignId}/status`, {
      method: 'PATCH',
      body: { status },
    });
  },

  archive(organizationId: string, campaignId: string) {
    return request<{ archived: boolean; deleted: boolean; status: string }>(
      `/organizations/${organizationId}/campaigns/${campaignId}`,
      { method: 'DELETE' },
    );
  },
};
