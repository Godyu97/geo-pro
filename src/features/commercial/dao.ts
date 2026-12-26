import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { runStatuses } from "../monitoring/contracts.ts";
import { validGrantQuery } from "../team-access/dao.ts";
import {
  canonicalDelegationActions,
  delegationActionStatuses,
  delegationListLimit,
  type CanonicalDelegationActions,
} from "./contracts.ts";

const flag = z.union([z.literal(0), z.literal(1)]);

const accessRow = z.object({
  organizationId: brandIdSchema,
  membershipActive: flag,
  delegationId: brandIdSchema.nullable(),
  brandId: brandIdSchema.nullable(),
  brandName: z.string().min(1).nullable(),
  delegationActive: flag.nullable(),
  grantActive: flag.nullable(),
  expiresAt: z.string().nullable(),
  scope: z.string().nullable(),
  allowedActions: z.enum(canonicalDelegationActions).nullable(),
  actionId: brandIdSchema.nullable(),
  actionStatus: z.enum(delegationActionStatuses).nullable(),
});

const portfolioAccessRow = accessRow.extend({
  latestRunStatus: z.enum(runStatuses).nullable(),
  latestSnapshotAt: z.string().nullable(),
});

const managedRow = z.object({
  delegationId: brandIdSchema,
  brandId: brandIdSchema,
  organizationId: brandIdSchema,
  delegationActive: flag,
  expiresAt: z.string(),
  allowedActions: z.enum(canonicalDelegationActions),
  actionId: brandIdSchema.nullable(),
  actionStatus: z.enum(delegationActionStatuses).nullable(),
});

const brandOptionRow = z.object({
  brandId: brandIdSchema,
  name: z.string().min(1).nullable(),
});

const brandGateRow = z.object({
  groupId: brandIdSchema.nullable(),
  status: z.enum(["active", "archived"]),
  frozenAt: z.string().nullable(),
});

const delegationRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  organizationId: brandIdSchema,
  active: flag,
  expiresAt: z.string(),
});

export type DelegationAccess = {
  memberships: { organizationId: string }[];
  delegations: {
    id: string;
    organizationId: string;
    brandId: string;
    brandName: string | null;
    active: boolean;
    grantActive: boolean;
    expiresAt: string;
    scope: string;
    allowedActions: CanonicalDelegationActions;
    actions: { id: string; status: "queued" | "stopped" }[];
  }[];
};

type PortfolioActivity = Pick<z.infer<typeof portfolioAccessRow>, "latestRunStatus" | "latestSnapshotAt">;

// One statement for every organization or group the user belongs to. Brand id is not a parameter.
export function delegationAccessQuery(userId: string, now: string) {
  return {
    sql: `SELECT m.organization_id AS "organizationId", m.active AS "membershipActive",
        d.id AS "delegationId", d.brand_id AS "brandId", b.owner_id AS "brandOwnerId", v.name AS "brandName",
        CASE WHEN b.id IS NOT NULL THEN d.active ELSE 0 END AS "delegationActive",
        d.active AS "grantActive",
        d.expires_at AS "expiresAt", d.scope AS "scope", d.allowed_actions AS "allowedActions",
        a.id AS "actionId", a.status AS "actionStatus"
      FROM (
        SELECT organization_id, user_id, active FROM agency_membership
        UNION ALL
        SELECT group_id AS organization_id, user_id, active FROM team_group_member
      ) m
      LEFT JOIN brand_delegation d ON d.organization_id = m.organization_id
      LEFT JOIN brand b ON b.id = d.brand_id AND b.status = 'active' AND b.frozen_at IS NULL
        AND d.active = 1 AND d.expires_at > ?
      LEFT JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
      LEFT JOIN delegation_action a ON a.delegation_id = d.id
      WHERE m.user_id = ? AND m.active = 1
      ORDER BY d.brand_id, d.id, a.id
      LIMIT ?`,
    values: [now, userId, delegationListLimit] as QueryValue[],
  };
}

// Read each visible brand once in the same statement that checks membership, grant and brand state.
export function delegationPortfolioQuery(userId: string, now: string) {
  const access = delegationAccessQuery(userId, now);
  return {
    sql: `WITH portfolio AS (${access.sql}),
      visible_brands AS (
        SELECT DISTINCT "brandId", "brandOwnerId" FROM portfolio WHERE "delegationActive" = 1
      ),
      activity AS MATERIALIZED (
        SELECT b."brandId",
          (SELECT r.status FROM monitoring_run r WHERE r.brand_id = b."brandId"
           ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS "latestRunStatus",
          (SELECT s.created_at FROM report_snapshot s WHERE s.brand_id = b."brandId" AND s.owner_id = b."brandOwnerId"
           ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS "latestSnapshotAt"
        FROM visible_brands b
      )
      SELECT p.*, a."latestRunStatus", a."latestSnapshotAt"
      FROM portfolio p
      LEFT JOIN activity a ON a."brandId" = p."brandId" AND p."delegationActive" = 1
      ORDER BY p."brandId", p."delegationId", p."actionId"`,
    values: access.values,
  };
}

export function managedDelegationQuery(actorId: string, now: string) {
  const grants = validGrantQuery(actorId, now);
  return {
    sql: `SELECT d.id AS "delegationId", d.brand_id AS "brandId", d.organization_id AS "organizationId",
        d.active AS "delegationActive", d.expires_at AS "expiresAt", d.allowed_actions AS "allowedActions",
        a.id AS "actionId", a.status AS "actionStatus"
      FROM brand_delegation d
      JOIN brand b ON b.id = d.brand_id
      JOIN (${grants.sql}) g ON g."brandId" = b.id AND g.role = 'owner'
      LEFT JOIN delegation_action a ON a.delegation_id = d.id
      WHERE b.status = 'active' AND b.frozen_at IS NULL
      ORDER BY d.brand_id, d.id, a.id
      LIMIT ?`,
    values: [...grants.values, delegationListLimit] as QueryValue[],
  };
}

export function managedDelegationForBrandQuery(brandId: string) {
  return {
    sql: `SELECT d.id AS "delegationId", d.brand_id AS "brandId", d.organization_id AS "organizationId",
        d.active AS "delegationActive", d.expires_at AS "expiresAt", d.allowed_actions AS "allowedActions",
        a.id AS "actionId", a.status AS "actionStatus"
      FROM brand_delegation d
      JOIN brand b ON b.id = d.brand_id
      LEFT JOIN delegation_action a ON a.delegation_id = d.id
      WHERE d.brand_id = ? AND b.status = 'active' AND b.frozen_at IS NULL
      ORDER BY d.brand_id, d.id, a.id
      LIMIT ?`,
    values: [brandId, delegationListLimit] as QueryValue[],
  };
}

export function manageableBrandsQuery(actorId: string, now: string, requestedBrandId?: string) {
  const grants = validGrantQuery(actorId, now);
  return {
    sql: `SELECT b.id AS "brandId", v.name AS "name"
      FROM brand b
      JOIN (${grants.sql}) g ON g."brandId" = b.id AND g.role = 'owner'
      LEFT JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
      WHERE b.status = 'active' AND b.frozen_at IS NULL
      ORDER BY CASE WHEN b.id = ? THEN 0 ELSE 1 END, b.id
      LIMIT ?`,
    values: [...grants.values, requestedBrandId ?? "", delegationListLimit] as QueryValue[],
  };
}

function groupAccess(rows: z.infer<typeof accessRow>[]): DelegationAccess {
  const memberships = new Map<string, { organizationId: string }>();
  const delegations = new Map<string, DelegationAccess["delegations"][number]>();
  for (const row of rows) {
    memberships.set(row.organizationId, { organizationId: row.organizationId });
    if (!row.delegationId || !row.brandId || row.delegationActive === null || row.grantActive === null
      || !row.expiresAt || !row.scope || !row.allowedActions) continue;
    let delegation = delegations.get(row.delegationId);
    if (!delegation) {
      delegation = {
        id: row.delegationId,
        organizationId: row.organizationId,
        brandId: row.brandId,
        brandName: row.brandName,
        active: row.delegationActive === 1,
        grantActive: row.grantActive === 1,
        expiresAt: row.expiresAt,
        scope: row.scope,
        allowedActions: row.allowedActions,
        actions: [],
      };
      delegations.set(row.delegationId, delegation);
    }
    if (row.actionId && row.actionStatus && !delegation.actions.some((action) => action.id === row.actionId)) {
      delegation.actions.push({ id: row.actionId, status: row.actionStatus });
    }
  }
  return { memberships: [...memberships.values()], delegations: [...delegations.values()] };
}

function groupManagedRows(rows: unknown[]) {
  const delegations = new Map<string, z.infer<typeof managedRow> & { actions: { id: string; status: "queued" | "stopped" }[] }>();
  for (const raw of rows) {
    const row = managedRow.parse(raw);
    let delegation = delegations.get(row.delegationId);
    if (!delegation) {
      delegation = { ...row, actions: [] };
      delegations.set(row.delegationId, delegation);
    }
    if (row.actionId && row.actionStatus && !delegation.actions.some((action) => action.id === row.actionId)) {
      delegation.actions.push({ id: row.actionId, status: row.actionStatus });
    }
  }
  return [...delegations.values()];
}

export class DelegationDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  private query(sql: string, values: QueryValue[] = []) {
    return queryWithParameters(this.db, sql, values);
  }

  async accessForUser(userId: string, now: string) {
    const query = delegationAccessQuery(userId, now);
    const rows = await this.query(query.sql, query.values);
    return groupAccess(rows.map((row) => accessRow.parse(row)));
  }

  async portfolioForUser(userId: string, now: string) {
    const query = delegationPortfolioQuery(userId, now);
    const rows = (await this.query(query.sql, query.values)).map((row) => portfolioAccessRow.parse(row));
    const activity = new Map<string, PortfolioActivity>();
    for (const { brandId, delegationActive, latestRunStatus, latestSnapshotAt } of rows) {
      if (brandId && delegationActive === 1) activity.set(brandId, { latestRunStatus, latestSnapshotAt });
    }
    return { access: groupAccess(rows), activity };
  }

  async managedForOwner(actorId: string, now: string) {
    const query = managedDelegationQuery(actorId, now);
    const rows = await this.query(query.sql, query.values);
    return groupManagedRows(rows);
  }

  async managedForBrand(brandId: string) {
    const query = managedDelegationForBrandQuery(brandId);
    const rows = await this.query(query.sql, query.values);
    return groupManagedRows(rows);
  }

  async manageableBrands(actorId: string, now: string, requestedBrandId?: string) {
    const query = manageableBrandsQuery(actorId, now, requestedBrandId);
    const rows = await this.query(query.sql, query.values);
    return rows.map((row) => brandOptionRow.parse(row));
  }

  async userExists(userId: string) {
    const [row] = await this.query('SELECT id FROM "user" WHERE id = ?', [userId]);
    return Boolean(row);
  }

  async activeMember(organizationId: string, userId: string) {
    const [row] = await this.query(
      `SELECT id FROM agency_membership WHERE organization_id = ? AND user_id = ? AND active = 1`,
      [organizationId, userId],
    );
    return Boolean(row);
  }

  async organizationHasMember(organizationId: string) {
    const [row] = await this.query(
      `SELECT id FROM agency_membership WHERE organization_id = ? AND active = 1
       UNION ALL
       SELECT id FROM team_group_member WHERE group_id = ? AND active = 1
       LIMIT 1`,
      [organizationId, organizationId],
    );
    return Boolean(row);
  }

  async brandGate(brandId: string) {
    const [row] = await this.query(
      `SELECT bg.group_id AS "groupId", b.status, b.frozen_at AS "frozenAt"
       FROM brand b
       LEFT JOIN brand_group bg ON bg.brand_id = b.id
       WHERE b.id = ?`,
      [brandId],
    );
    return row ? brandGateRow.parse(row) : null;
  }

  async insertMembership(row: { id: string; organizationId: string; userId: string; createdAt: string }) {
    await this.query(
      `INSERT INTO agency_membership (id, organization_id, user_id, active, created_at) VALUES (?, ?, ?, 1, ?)`,
      [row.id, row.organizationId, row.userId, row.createdAt],
    );
  }

  async insertDelegation(row: {
    id: string;
    brandId: string;
    organizationId: string;
    expiresAt: string;
    scope: string;
    allowedActions: CanonicalDelegationActions;
    createdAt: string;
  }) {
    await this.query(
      `INSERT INTO brand_delegation
        (id, brand_id, organization_id, active, expires_at, scope, allowed_actions, created_at, expired_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, NULL)`,
      [row.id, row.brandId, row.organizationId, row.expiresAt, row.scope, row.allowedActions, row.createdAt],
    );
  }

  async insertAction(row: { id: string; delegationId: string; createdAt: string }) {
    await this.query(
      `INSERT INTO delegation_action (id, delegation_id, status, created_at) VALUES (?, ?, 'queued', ?)`,
      [row.id, row.delegationId, row.createdAt],
    );
  }

  async delegationById(id: string) {
    const [row] = await this.query(
      `SELECT d.id, d.brand_id AS "brandId", d.organization_id AS "organizationId", d.active, d.expires_at AS "expiresAt"
       FROM brand_delegation d
       WHERE d.id = ?`,
      [id],
    );
    return row ? delegationRow.parse(row) : null;
  }

  async expire(id: string, now: string) {
    const rows = await this.query(
      `UPDATE brand_delegation SET active = 0, expired_at = ? WHERE id = ? AND active = 1 RETURNING id`,
      [now, id],
    );
    return rows.length === 1;
  }

  async stopQueued(delegationId: string) {
    await this.query(
      `UPDATE delegation_action SET status = 'stopped' WHERE delegation_id = ? AND status = 'queued'`,
      [delegationId],
    );
  }

  async stopAction(id: string) {
    await this.query(
      `UPDATE delegation_action SET status = 'stopped' WHERE id = ? AND status = 'queued'`,
      [id],
    );
  }
}
