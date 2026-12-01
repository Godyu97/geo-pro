import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandFieldsSchema, brandIdSchema, brandStatusSchema } from "../brands/contracts.ts";
import { opaqueIdSchema } from "../maintenance/contracts.ts";
import { teamRoles } from "../team-access/contracts.ts";
import { platformRoleSchema } from "../team-access/platform-role.ts";
import {
  adminAuditActions,
  adminAuditLimit,
  adminListLimit,
  type AdminAuditAction,
  type AdminAuditItem,
  type AdminBrandDetailView,
  type AdminBrandListItem,
  type AdminBrandMemberItem,
  type AdminGroupSummary,
  type AdminSearchQuery,
} from "./contracts.ts";

function escapeLike(value: string) {
  return value.replace(/[!%_]/g, "!$&");
}

function likePattern(value: string) {
  return `%${escapeLike(value.toLowerCase())}%`;
}

const groupSummaryRow = z.object({
  id: brandIdSchema,
  name: z.string(),
  kind: z.enum(["personal", "team"]),
  ownerUserId: opaqueIdSchema,
  ownerName: z.string(),
  ownerEmail: z.string(),
  brandCount: z.coerce.number().int().nonnegative(),
});

const brandListRow = z.object({
  brandId: brandIdSchema,
  name: z.string(),
  status: brandStatusSchema,
  frozenAt: z.string().nullable(),
  revision: z.coerce.number().int().positive(),
  entityVersion: z.coerce.number().int().positive(),
  createdAt: z.string(),
  ownerId: opaqueIdSchema,
  ownerName: z.string(),
  ownerEmail: z.string(),
  groupId: brandIdSchema.nullable(),
  groupName: z.string().nullable(),
  groupKind: z.enum(["personal", "team"]).nullable(),
});

const memberCountRow = z.object({
  brandId: brandIdSchema,
  members: z.coerce.number().int().nonnegative(),
});

const brandDetailRow = z.object({
  id: brandIdSchema,
  status: brandStatusSchema,
  frozenAt: z.string().nullable(),
  restoreUntil: z.string().nullable(),
  revision: z.coerce.number().int().positive(),
  entityVersion: z.coerce.number().int().positive(),
  createdAt: z.string(),
  versionCreatedAt: z.string(),
  name: z.string(),
  content: z.string(),
  ownerId: opaqueIdSchema,
  ownerName: z.string(),
  ownerEmail: z.string(),
  ownerPlatformRole: platformRoleSchema,
  groupId: brandIdSchema.nullable(),
  groupName: z.string().nullable(),
  groupKind: z.enum(["personal", "team"]).nullable(),
  groupOwnerUserId: opaqueIdSchema.nullable(),
  observations: z.coerce.number().int().nonnegative(),
  contentVersions: z.coerce.number().int().nonnegative(),
  reportSnapshots: z.coerce.number().int().nonnegative(),
});

const memberDetailRow = z.object({
  grantId: brandIdSchema,
  userId: opaqueIdSchema,
  userName: z.string(),
  userEmail: z.string(),
  platformRole: platformRoleSchema,
  role: z.enum(teamRoles),
  active: z.union([z.literal(0), z.literal(1)]),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});

const auditRow = z.object({
  id: brandIdSchema,
  actorId: opaqueIdSchema,
  actorName: z.string(),
  actorEmail: z.string(),
  targetBrandId: brandIdSchema,
  targetBrandName: z.string(),
  targetGroupId: brandIdSchema.nullable(),
  targetGroupName: z.string().nullable(),
  targetUserId: opaqueIdSchema.nullable(),
  targetUserName: z.string().nullable(),
  targetUserEmail: z.string().nullable(),
  action: z.enum(adminAuditActions),
  crossGroup: z.union([z.literal(0), z.literal(1)]),
  summary: z.string(),
  occurredAt: z.string(),
});

export class AdminDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  private query(sql: string, values: QueryValue[] = []) {
    return queryWithParameters(this.db, sql, values);
  }

  async lockBrand(brandId: string) {
    const lock = this.db.kind === "postgresql" ? " FOR UPDATE" : "";
    const [row] = await this.query(
      `SELECT b.id, b.owner_id AS "ownerId", b.status, b.revision, b.entity_version AS "entityVersion",
         b.created_at AS "createdAt", b.frozen_at AS "frozenAt",
         (SELECT bg.group_id FROM brand_group bg WHERE bg.brand_id = b.id LIMIT 1) AS "groupId"
       FROM brand b
       WHERE b.id = ?${lock}`,
      [brandId],
    );
    if (!row) return null;
    return z.object({
      id: brandIdSchema,
      ownerId: opaqueIdSchema,
      status: brandStatusSchema,
      revision: z.coerce.number().int().positive(),
      entityVersion: z.coerce.number().int().positive(),
      createdAt: z.string(),
      frozenAt: z.string().nullable(),
      groupId: brandIdSchema.nullable(),
    }).parse(row);
  }

  async isActiveGroupMember(groupId: string, userId: string) {
    const [row] = await this.query(
      `SELECT 1 AS ok FROM team_group_member WHERE group_id = ? AND user_id = ? AND active = 1 LIMIT 1`,
      [groupId, userId],
    );
    return Boolean(row);
  }

  async listGroups(limit = adminListLimit): Promise<AdminGroupSummary[]> {
    const rows = await this.query(
      `SELECT g.id, g.name, g.kind, g.owner_user_id AS "ownerUserId",
         u.name AS "ownerName", u.email AS "ownerEmail",
         (SELECT count(*) FROM brand_group bg WHERE bg.group_id = g.id) AS "brandCount"
       FROM team_group g
       JOIN "user" u ON u.id = g.owner_user_id
       ORDER BY g.created_at DESC, g.id DESC
       LIMIT ?`,
      [limit],
    );
    return rows.map((row) => groupSummaryRow.parse(row));
  }

  async searchBrands(filter: AdminSearchQuery, now: string): Promise<AdminBrandListItem[]> {
    const clauses: string[] = [];
    const values: QueryValue[] = [];

    if (filter.userId) {
      clauses.push(`(b.owner_id = ? OR EXISTS (
        SELECT 1 FROM brand_member_grant bmg
        WHERE bmg.brand_id = b.id AND bmg.user_id = ? AND bmg.active = 1 AND (bmg.expires_at IS NULL OR bmg.expires_at > ?)
      ))`);
      values.push(filter.userId, filter.userId, now);
    }

    if (filter.userQuery) {
      const pattern = likePattern(filter.userQuery);
      clauses.push(`(
        lower(u.email) LIKE ? ESCAPE '!'
        OR lower(u.name) LIKE ? ESCAPE '!'
        OR lower(u.id) LIKE ? ESCAPE '!'
        OR EXISTS (
          SELECT 1 FROM brand_member_grant bmg
          JOIN "user" mu ON mu.id = bmg.user_id
          WHERE bmg.brand_id = b.id AND bmg.active = 1 AND (bmg.expires_at IS NULL OR bmg.expires_at > ?)
            AND (lower(mu.email) LIKE ? ESCAPE '!' OR lower(mu.name) LIKE ? ESCAPE '!' OR lower(mu.id) LIKE ? ESCAPE '!')
        )
      )`);
      values.push(pattern, pattern, pattern, now, pattern, pattern, pattern);
    }

    if (filter.groupId) {
      clauses.push(`bg.group_id = ?`);
      values.push(filter.groupId);
    }

    if (filter.groupQuery) {
      const pattern = likePattern(filter.groupQuery);
      clauses.push(`(lower(g.name) LIKE ? ESCAPE '!' OR lower(g.id) LIKE ? ESCAPE '!')`);
      values.push(pattern, pattern);
    }

    if (filter.brandQuery) {
      const pattern = likePattern(filter.brandQuery);
      clauses.push(`(lower(v.name) LIKE ? ESCAPE '!' OR lower(b.id) LIKE ? ESCAPE '!')`);
      values.push(pattern, pattern);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = await this.query(
      `SELECT b.id AS "brandId", v.name, b.status, b.frozen_at AS "frozenAt",
         b.revision, b.entity_version AS "entityVersion", b.created_at AS "createdAt",
         b.owner_id AS "ownerId", u.name AS "ownerName", u.email AS "ownerEmail",
         bg.group_id AS "groupId", g.name AS "groupName", g.kind AS "groupKind"
       FROM brand b
       JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
       JOIN "user" u ON u.id = b.owner_id
       LEFT JOIN brand_group bg ON bg.brand_id = b.id
       LEFT JOIN team_group g ON g.id = bg.group_id
       ${whereSql}
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT ?`,
      [...values, filter.limit],
    );
    const parsedRows = rows.map((row) => brandListRow.parse(row));
    if (parsedRows.length === 0) return [];

    const brandIds = parsedRows.map((row) => row.brandId);
    const memberRows = await this.query(
      `SELECT brand_id AS "brandId", count(*) AS "members"
       FROM brand_member_grant
       WHERE brand_id IN (${brandIds.map(() => "?").join(", ")})
         AND active = 1 AND (expires_at IS NULL OR expires_at > ?)
       GROUP BY brand_id`,
      [...brandIds, now],
    );
    const counts = new Map<string, number>();
    for (const row of memberRows) {
      const parsed = memberCountRow.parse(row);
      counts.set(parsed.brandId, parsed.members);
    }

    return parsedRows.map((row) => ({
      ...row,
      activeMemberCount: counts.get(row.brandId) ?? 0,
    }));
  }

  async brandDetail(brandId: string, now: string): Promise<AdminBrandDetailView | null> {
    const [row] = await this.query(
      `SELECT b.id, b.status, b.frozen_at AS "frozenAt", b.restore_until AS "restoreUntil",
         b.revision, b.entity_version AS "entityVersion", b.created_at AS "createdAt",
         v.created_at AS "versionCreatedAt", v.name, v.content,
         b.owner_id AS "ownerId", u.name AS "ownerName", u.email AS "ownerEmail",
         COALESCE(r.role, 'user') AS "ownerPlatformRole",
         bg.group_id AS "groupId", g.name AS "groupName", g.kind AS "groupKind", g.owner_user_id AS "groupOwnerUserId",
         (SELECT count(*) FROM answer_observation o WHERE o.brand_id = b.id) AS "observations",
         (SELECT count(*) FROM content_version cv WHERE cv.brand_id = b.id) AS "contentVersions",
         (SELECT count(*) FROM report_snapshot rs WHERE rs.brand_id = b.id) AS "reportSnapshots"
       FROM brand b
       JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
       JOIN "user" u ON u.id = b.owner_id
       LEFT JOIN platform_account_role r ON r.user_id = u.id
       LEFT JOIN brand_group bg ON bg.brand_id = b.id
       LEFT JOIN team_group g ON g.id = bg.group_id
       WHERE b.id = ?`,
      [brandId],
    );
    if (!row) return null;
    const detail = brandDetailRow.parse(row);
    const fields = brandFieldsSchema.parse({ ...JSON.parse(detail.content), name: detail.name });

    const [memberRows, audits] = await Promise.all([
      this.query(
        `SELECT m.id AS "grantId", m.user_id AS "userId", u.name AS "userName", u.email AS "userEmail",
           COALESCE(r.role, 'user') AS "platformRole", m.role, m.active,
           m.expires_at AS "expiresAt", m.revoked_at AS "revokedAt"
         FROM brand_member_grant m
         JOIN "user" u ON u.id = m.user_id
         LEFT JOIN platform_account_role r ON r.user_id = u.id
         WHERE m.brand_id = ?
         ORDER BY m.active DESC, m.created_at ASC, m.id ASC
         LIMIT ?`,
        [brandId, adminListLimit],
      ),
      this.listAuditsForBrand(brandId),
    ]);

    const members: AdminBrandMemberItem[] = memberRows.map((memberRow) => {
      const parsed = memberDetailRow.parse(memberRow);
      return {
        ...parsed,
        expired: parsed.expiresAt !== null && parsed.expiresAt <= now,
      };
    });

    return {
      brand: {
        id: detail.id,
        status: detail.status,
        frozenAt: detail.frozenAt,
        restoreUntil: detail.restoreUntil,
        revision: detail.revision,
        entityVersion: detail.entityVersion,
        createdAt: detail.createdAt,
        versionCreatedAt: detail.versionCreatedAt,
        fields,
      },
      owner: {
        id: detail.ownerId,
        name: detail.ownerName,
        email: detail.ownerEmail,
        platformRole: detail.ownerPlatformRole,
      },
      group: detail.groupId && detail.groupName && detail.groupKind && detail.groupOwnerUserId ? {
        id: detail.groupId,
        name: detail.groupName,
        kind: detail.groupKind,
        ownerUserId: detail.groupOwnerUserId,
      } : null,
      counts: {
        observations: detail.observations,
        contentVersions: detail.contentVersions,
        reportSnapshots: detail.reportSnapshots,
      },
      members,
      audits,
    };
  }

  async insertAudit(entry: {
    id: string;
    actorId: string;
    targetBrandId: string;
    targetGroupId: string | null;
    targetUserId: string | null;
    action: AdminAuditAction;
    crossGroup: 0 | 1;
    summary: string;
    occurredAt: string;
  }) {
    await this.query(
      `INSERT INTO admin_brand_audit
        (id, actor_id, target_brand_id, target_group_id, target_user_id, action, cross_group, summary, occurred_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.actorId,
        entry.targetBrandId,
        entry.targetGroupId,
        entry.targetUserId,
        entry.action,
        entry.crossGroup,
        entry.summary,
        entry.occurredAt,
      ],
    );
  }

  private mapAuditRows(rows: Record<string, unknown>[]): AdminAuditItem[] {
    return rows.map((row) => {
      const parsed = auditRow.parse(row);
      return {
        ...parsed,
        crossGroup: parsed.crossGroup === 1,
      };
    });
  }

  async listAuditsForBrand(brandId: string, limit = adminAuditLimit): Promise<AdminAuditItem[]> {
    const rows = await this.query(
      `SELECT a.id, a.actor_id AS "actorId", actor.name AS "actorName", actor.email AS "actorEmail",
         a.target_brand_id AS "targetBrandId", v.name AS "targetBrandName",
         a.target_group_id AS "targetGroupId", g.name AS "targetGroupName",
         a.target_user_id AS "targetUserId", target.name AS "targetUserName", target.email AS "targetUserEmail",
         a.action, a.cross_group AS "crossGroup", a.summary, a.occurred_at AS "occurredAt"
       FROM admin_brand_audit a
       JOIN "user" actor ON actor.id = a.actor_id
       JOIN brand b ON b.id = a.target_brand_id
       JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
       LEFT JOIN team_group g ON g.id = a.target_group_id
       LEFT JOIN "user" target ON target.id = a.target_user_id
       WHERE a.target_brand_id = ?
       ORDER BY a.occurred_at DESC, a.id DESC
       LIMIT ?`,
      [brandId, limit],
    );
    return this.mapAuditRows(rows);
  }

  async listRecentAudits(limit = adminAuditLimit): Promise<AdminAuditItem[]> {
    const rows = await this.query(
      `SELECT a.id, a.actor_id AS "actorId", actor.name AS "actorName", actor.email AS "actorEmail",
         a.target_brand_id AS "targetBrandId", v.name AS "targetBrandName",
         a.target_group_id AS "targetGroupId", g.name AS "targetGroupName",
         a.target_user_id AS "targetUserId", target.name AS "targetUserName", target.email AS "targetUserEmail",
         a.action, a.cross_group AS "crossGroup", a.summary, a.occurred_at AS "occurredAt"
       FROM admin_brand_audit a
       JOIN "user" actor ON actor.id = a.actor_id
       JOIN brand b ON b.id = a.target_brand_id
       JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
       LEFT JOIN team_group g ON g.id = a.target_group_id
       LEFT JOIN "user" target ON target.id = a.target_user_id
       ORDER BY a.occurred_at DESC, a.id DESC
       LIMIT ?`,
      [limit],
    );
    return this.mapAuditRows(rows);
  }
}
