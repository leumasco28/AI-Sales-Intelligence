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
