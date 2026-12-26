import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";
import type { runStatuses } from "../monitoring/contracts.ts";

export const delegationListLimit = 200;
export const delegationActionStatuses = ["queued", "stopped"] as const;
export const delegationActionScopes = ["read", "write", "download"] as const;
export const delegationPortfolioStatuses = ["active", "expiring", "expired", "revoked"] as const;
export const delegationPortfolioStatusSchema = z.enum(delegationPortfolioStatuses);
export const delegationActionScopeSchema = z.enum(delegationActionScopes);
export const canonicalDelegationActions = ["read", "read,download", "read,write", "read,write,download"] as const;
export type DelegationActionScope = (typeof delegationActionScopes)[number];
export type DelegationPortfolioStatus = (typeof delegationPortfolioStatuses)[number];
export type PortfolioRunStatus = (typeof runStatuses)[number];
export type CanonicalDelegationActions = (typeof canonicalDelegationActions)[number];

export function normalizeDelegationActions(actions?: readonly DelegationActionScope[]): CanonicalDelegationActions {
  const set = new Set<DelegationActionScope>(actions ?? []);
  const hasWrite = set.has("write");
  const hasDownload = set.has("download");
  if (hasWrite && hasDownload) return "read,write,download";
  if (hasWrite) return "read,write";
  if (hasDownload) return "read,download";
  return "read";
}

export function parseDelegationActions(value: string): DelegationActionScope[] {
  const parts = value.split(",");
  const result: DelegationActionScope[] = ["read"];
  if (parts.includes("write")) result.push("write");
  if (parts.includes("download")) result.push("download");
  return result;
}

const evidenceIdSchema = z.string().regex(/^[a-z0-9-]{8,64}$/);

export const delegationScopeSchema = z.string().trim().max(600).refine((value) => {
  const parts = value.split(",");
  return parts.length >= 1 && parts.length <= 8 && parts.every((part) => evidenceIdSchema.safeParse(part).success);
});

const expiresAtSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

export const registerMembershipSchema = z.strictObject({
  organizationId: brandIdSchema,
  userId: z.string().trim().min(1).max(128),
});

export const registerDelegationSchema = z.strictObject({
  brandId: brandIdSchema,
  organizationId: brandIdSchema,
  expiresAt: expiresAtSchema,
  scope: delegationScopeSchema,
  actions: z.array(delegationActionScopeSchema).min(1).max(3).optional(),
});

export const expireDelegationSchema = z.strictObject({});

export const delegationErrors = {
  SESSION_REQUIRED: 401,
  INVALID_INPUT: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type DelegationError = keyof typeof delegationErrors;
export type RegisterMembershipInput = z.infer<typeof registerMembershipSchema>;
export type RegisterDelegationInput = z.infer<typeof registerDelegationSchema>;
export type DelegationActionStatus = (typeof delegationActionStatuses)[number];

export type PortfolioRowView = {
  delegationId: string;
  brandId: string;
  summary: "blocked" | "visible";
  evidenceIds: string[];
};

export type PortfolioWorkspaceRow = Omit<PortfolioRowView, "summary"> & {
  status: DelegationPortfolioStatus;
} & (
  | { summary: "blocked" }
  | {
    summary: "visible";
    brandName: string | null;
    expiresAt: string;
    latestRunStatus: PortfolioRunStatus | null;
    latestSnapshotAt: string | null;
  }
);

export type DelegationActionView = {
  id: string;
  delegationId: string;
  brandId: string;
  status: DelegationActionStatus;
};

export type ManagedDelegationView = {
  id: string;
  brandId: string;
  organizationId: string;
  active: 0 | 1;
  expiresAt: string;
  allowedActions: CanonicalDelegationActions;
};

export type DelegationWorkspace = {
  memberships: { organizationId: string }[];
  portfolio: PortfolioWorkspaceRow[];
  portfolioActions: Record<string, DelegationActionScope[]>;
  actions: DelegationActionView[];
  managed: ManagedDelegationView[];
  brands: { id: string; name: string }[];
  brandNames?: Record<string, string>;
  readOnly?: boolean;
};
