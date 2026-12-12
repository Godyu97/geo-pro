import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { brandDutyAllows } from "../team-access/rules.ts";
import { authorizeAssetViewer, authorizeAssetWrite, withLockedAssetWrite } from "./brand-access.ts";
import { cloneTemplate, templateAllowsInvention } from "./rules.ts";
import type {
  CloneContentTemplateInput,
  ExportContentTemplateInput,
  TemplateClone,
  TemplateExport,
  TemplateList,
  TemplateUpdate,
  TemplateView,
  UpdateContentTemplateInput,
} from "./template-contracts.ts";
import {
  insertContentTemplateClone,
  listBrandTemplates,
  listSystemTemplates,
  loadContentTemplate,
  updateOwnedContentTemplate,
  type ContentTemplateRow,
  type LoadedContentTemplate,
} from "./template-dao.ts";

function clock() {
  return new Date().toISOString();
}

function toView(row: ContentTemplateRow): TemplateView {
  return {
    id: row.id,
    name: row.name,
    system: row.system === 1,
    status: row.status,
    asksToInventCaseStudy: row.asksToInventCaseStudy === 1,
    gates: {
      fact: row.factGate === 1,
      publicLicense: row.publicLicenseGate === 1,
      review: row.reviewGate === 1,
    },
    sourceTemplateId: row.sourceTemplateId,
    readOnly: row.system === 1,
  };
}

function visible(row: LoadedContentTemplate, ownerId: string, brandId: string) {
  if (row.system === 1) return true;
  return row.ownerId === ownerId && row.brandId === brandId;
}

export async function listContentTemplates(db: QueryConnection, actorId: string, brandId: string): Promise<TemplateList> {
  const scope = await authorizeAssetViewer(db, actorId, brandId, clock());
  if (!scope) return { error: "NOT_FOUND" };
  const [systemRows, ownRows] = await Promise.all([
    listSystemTemplates(db),
    listBrandTemplates(db, scope.ownerId, brandId),
  ]);
  return {
    templates: [...systemRows, ...ownRows].map(toView),
    canManage: scope.role !== null && brandDutyAllows(scope.role, "write"),
  };
}

export async function cloneContentTemplate(
  db: DatabaseConnection,
  actorId: string,
  input: CloneContentTemplateInput,
  now = clock(),
): Promise<TemplateClone> {
  return withLockedAssetWrite(db, actorId, input.brandId, now, async (tx, ownerId) => {
    const source = await loadContentTemplate(tx, input.id);
    if (!source || !visible(source, ownerId, input.brandId)) return { error: "NOT_FOUND" };
    const decision = cloneTemplate({
      system: source.system === 1,
      gates: {
        fact: input.gates.fact && source.factGate === 1,
        publicLicense: input.gates.publicLicense && source.publicLicenseGate === 1,
        review: input.gates.review && source.reviewGate === 1,
      },
    });
    if (!decision.cloned) return { error: "GATE_REQUIRED", reason: decision.reason };
    const inserted = await insertContentTemplateClone(tx, {
      id: randomUUID(),
      brandId: input.brandId,
      ownerId,
      sourceTemplateId: source.id,
      asksToInventCaseStudy: source.asksToInventCaseStudy,
      name: input.name ?? source.name,
      createdAt: now,
    });
    return { template: toView(inserted), readOnlySource: decision.readOnlySource };
  });
}

export async function exportContentTemplate(
  db: QueryConnection,
  actorId: string,
  input: ExportContentTemplateInput,
  now = clock(),
): Promise<TemplateExport> {
  const auth = await authorizeAssetWrite(db, actorId, input.brandId, now);
  if ("error" in auth) return { error: auth.error };
  const source = await loadContentTemplate(db, input.id);
  if (!source || !visible(source, auth.scope.ownerId, input.brandId)) return { error: "NOT_FOUND" };
  const decision = templateAllowsInvention({ asksToInventCaseStudy: source.asksToInventCaseStudy === 1 });
  return { allowed: false, reason: decision.reason };
}

export async function updateContentTemplate(
  db: DatabaseConnection,
  actorId: string,
  input: UpdateContentTemplateInput,
  now = clock(),
): Promise<TemplateUpdate> {
  return withLockedAssetWrite(db, actorId, input.brandId, now, async (tx, ownerId) => {
    const current = await loadContentTemplate(tx, input.id);
    if (!current || !visible(current, ownerId, input.brandId)) return { error: "NOT_FOUND" };
    if (current.system === 1) return { error: "SYSTEM_READONLY" };
    const decision = cloneTemplate({ system: false, gates: input.gates });
    if (!decision.cloned) return { error: "GATE_REQUIRED", reason: decision.reason };
    const updated = await updateOwnedContentTemplate(tx, {
      id: current.id,
      brandId: input.brandId,
      ownerId,
      name: input.name,
      status: input.status,
      updatedAt: now,
    });
    if (!updated) return { error: "NOT_FOUND" };
    return { template: toView(updated) };
  });
}
