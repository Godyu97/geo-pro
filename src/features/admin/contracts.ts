import { z } from "zod";
import { opaqueIdSchema } from "../maintenance/contracts.ts";
import { brandFieldsSchema, brandIdSchema, type BrandFields } from "../brands/contracts.ts";
import { teamRoles, type TeamRole } from "../team-access/contracts.ts";
import type { PlatformRole } from "../team-access/platform-role.ts";

export const adminListLimit = 50;
export const adminAuditLimit = 30;

const revisionSchema = z.number().int().positive().max(2_147_483_647);

const searchTermSchema = z.string().trim().max(120).optional().transform((value) => (value ? value : undefined));

export const adminSearchQuerySchema = z.strictObject({
  userQuery: searchTermSchema,
  groupQuery: searchTermSchema,
  brandQuery: searchTermSchema,
  groupId: brandIdSchema.optional(),
  userId: opaqueIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(adminListLimit).default(30),
});

export type AdminSearchQuery = z.infer<typeof adminSearchQuerySchema>;

export const adminBrandUpdateSchema = z.strictObject({
  action: z.literal("updateProfile"),
  operationId: brandIdSchema,
  expectedBrandRevision: revisionSchema,
  fields: brandFieldsSchema,
});

export type AdminBrandUpdateInput = z.infer<typeof adminBrandUpdateSchema>;

const grantAccountSchema = z.strictObject({
  action: z.literal("grantMember"),
  userId: opaqueIdSchema.optional(),
  email: z.string().trim().email().max(320).optional(),
  role: z.enum(teamRoles),
  expiresAt: z.iso.datetime({ precision: 3 }).nullable().optional(),
}).refine((value) => Boolean(value.userId) !== Boolean(value.email), {
  message: "Provide userId or email",
});

export const adminMemberCommandSchema = z.discriminatedUnion("action", [
  grantAccountSchema,
  z.strictObject({
    action: z.literal("revokeMember"),
    grantId: brandIdSchema,
  }),
  z.strictObject({
    action: z.literal("promoteMember"),
    grantId: brandIdSchema,
  }),
]);

export type AdminMemberCommand = z.infer<typeof adminMemberCommandSchema>;

export const adminAuditActions = [
  "brand.profile.update",
  "brand.member.grant",
  "brand.member.revoke",
  "brand.member.promote",
] as const;

export type AdminAuditAction = (typeof adminAuditActions)[number];

export const adminErrorStatuses = {
  SESSION_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  VERSION_CONFLICT: 409,
  OPERATION_CONFLICT: 409,
  CONFLICT: 409,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type AdminError = keyof typeof adminErrorStatuses;

export type AdminGroupSummary = {
  id: string;
  name: string;
  kind: "personal" | "team";
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string;
  brandCount: number;
};

export type AdminBrandListItem = {
  brandId: string;
  name: string;
  status: "active" | "archived";
  frozenAt: string | null;
  revision: number;
  entityVersion: number;
  createdAt: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  groupId: string | null;
  groupName: string | null;
  groupKind: "personal" | "team" | null;
  activeMemberCount: number;
};

export type AdminBrandMemberItem = {
  grantId: string;
  userId: string;
  userName: string;
  userEmail: string;
  platformRole: PlatformRole;
  role: TeamRole;
  active: 0 | 1;
  expiresAt: string | null;
  revokedAt: string | null;
  expired: boolean;
};

export type AdminAuditItem = {
  id: string;
  actorId: string;
  actorName: string;
  actorEmail: string;
  targetBrandId: string;
  targetBrandName: string;
  targetGroupId: string | null;
  targetGroupName: string | null;
  targetUserId: string | null;
  targetUserName: string | null;
  targetUserEmail: string | null;
  action: AdminAuditAction;
  crossGroup: boolean;
  summary: string;
  occurredAt: string;
};

export type AdminBrandDetailView = {
  brand: {
    id: string;
    status: "active" | "archived";
    frozenAt: string | null;
    restoreUntil: string | null;
    revision: number;
    entityVersion: number;
    createdAt: string;
    versionCreatedAt: string;
    fields: BrandFields;
  };
  owner: {
    id: string;
    name: string;
    email: string;
    platformRole: PlatformRole;
  };
  group: {
    id: string;
    name: string;
    kind: "personal" | "team";
    ownerUserId: string;
  } | null;
  counts: {
    observations: number;
    contentVersions: number;
    reportSnapshots: number;
  };
  members: AdminBrandMemberItem[];
  audits: AdminAuditItem[];
};
