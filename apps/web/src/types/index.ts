export interface SessionUser {
  id: string;
  email: string;
  fullName: string | null;
}

export interface MembershipSummary {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
  memberships: MembershipSummary[];
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  role: string;
}

export interface Member {
  userId: string;
  role: string;
  email: string;
  fullName: string | null;
  isActive: boolean;
  joinedAt: string;
}

export interface BusinessProfile {
  id: string;
  name: string;
  description: string | null;
  valueProposition: string | null;
  productCount?: number;
  campaignCount?: number;
  createdAt: string;
}

export interface Product {
  id: string;
  name: string;
  description: string | null;
  price: string | null;
  currency: string;
  active: boolean;
}

export interface Prospect {
  id: string;
  companyName: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  city: string | null;
  country: string;
  score: number | null;
  status: string;
  createdAt: string;
  contactCount?: number;
  sourceCount?: number;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Approval {
  id: string;
  approvalType: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  content: Record<string, unknown>;
  createdAt: string;
  reviewedAt: string | null;
  prospect?: { id: string; companyName: string } | null;
  reviewer?: { id: string; email: string } | null;
}

export interface Activity {
  id: string;
  activityType: string;
  description: string | null;
  createdAt: string;
  user?: { id: string; email: string } | null;
  prospect?: { id: string; companyName: string } | null;
}

export interface CsvImportResult {
  total: number;
  created: number;
  updated: number;
  failed: number;
  errors: Array<{ row: number; message: string }>;
}

// --- Sprint 02: campañas y discovery ---------------------------------------

export interface SearchConfig {
  providers: string[];
  keywords: string[];
  maxResultsPerProvider: number;
  minConfidence: number;
  includeCustomerProfile: boolean;
}

export interface CampaignLimits {
  maxDiscoveryRuns: number;
  maxCandidatesPerRun: number;
  maxProspects: number;
}

export interface Campaign {
  id: string;
  name: string;
  objective: string | null;
  status: string;
  targetIndustries: string[];
  targetLocations: Array<{ country: string; city?: string }> | null;
  customerProfile: Record<string, unknown> | null;
  searchConfig: SearchConfig | null;
  limits: CampaignLimits | null;
  businessProfileId: string;
  businessProfile?: { id: string; name: string } | null;
  products?: Array<{ product: { id: string; name: string; active: boolean } }>;
  prospectCount?: number;
  discoveryRunCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveryRun {
  id: string;
  campaignId: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
  providers: string[];
  attempts: number;
  foundCount: number;
  createdCount: number;
  enrichedCount: number;
  duplicateCount: number;
  invalidCount: number;
  providerStats: unknown;
  errorMessage: string | null;
  cancelRequestedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  campaign?: { id: string; name: string };
}

export interface CampaignProspectLink {
  campaignId: string;
  prospectId: string;
  reviewStatus: 'PENDING' | 'ACCEPTED' | 'DISCARDED';
  reviewNote: string | null;
  reviewedAt: string | null;
  discoveryProvider: string | null;
  discoveryRunId: string | null;
  sourceUrl: string | null;
  retrievedAt: string;
  prospect: Prospect & {
    sources?: Array<{ id: string; url: string; providerId: string | null; accessedAt: string }>;
    discoveryMeta?: unknown;
  };
}

export interface ProspectCorrection {
  id: string;
  changes: Array<{ field: string; previousValue: unknown; newValue: unknown }>;
  reason: string | null;
  createdAt: string;
  user?: { id: string; email: string } | null;
}
