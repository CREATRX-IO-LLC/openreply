/**
 * Raw-SQL access to Studio API tables. New file — see INCENSION-OVERLAY.md.
 * These tables are not in prisma/schema.prisma so the overlay stays small.
 */
import { prisma } from "@/lib/db/client";
import { newId } from "./ids";

export type Binding = {
  id: string;
  workspaceId: string;
  tenantKey: string;
  killSwitch: boolean;
};

export type AutomationMeta = {
  id: string;
  workspaceId: string;
  automationId: string;
  origin: string;
  archivedAt: Date | null;
};

export type AuditEvent = {
  id: string;
  workspaceId: string;
  automationId: string | null;
  actor: string;
  action: string;
  before: unknown;
  after: unknown;
  createdAt: Date;
};

export type FlowVersion = {
  id: string;
  workspaceId: string;
  automationId: string;
  version: number;
  snapshot: unknown;
  actor: string;
  createdAt: Date;
};

export async function getBinding(workspaceId: string): Promise<Binding | null> {
  const rows = await prisma.$queryRawUnsafe<Binding[]>(
    `SELECT id, "workspaceId", "tenantKey", "killSwitch"
     FROM "StudioWorkspaceBinding" WHERE "workspaceId" = $1 LIMIT 1`,
    workspaceId
  );
  return rows[0] ?? null;
}

export async function getBindingByTenant(
  tenantKey: string
): Promise<Binding | null> {
  const rows = await prisma.$queryRawUnsafe<Binding[]>(
    `SELECT id, "workspaceId", "tenantKey", "killSwitch"
     FROM "StudioWorkspaceBinding" WHERE "tenantKey" = $1 LIMIT 1`,
    tenantKey
  );
  return rows[0] ?? null;
}

export async function upsertBinding(input: {
  workspaceId: string;
  tenantKey: string;
}): Promise<Binding> {
  const existing = await getBinding(input.workspaceId);
  if (existing) {
    await prisma.$executeRawUnsafe(
      `UPDATE "StudioWorkspaceBinding"
       SET "tenantKey" = $2, "updatedAt" = NOW()
       WHERE "workspaceId" = $1`,
      input.workspaceId,
      input.tenantKey
    );
    return { ...existing, tenantKey: input.tenantKey };
  }
  const id = newId();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "StudioWorkspaceBinding"
      (id, "workspaceId", "tenantKey", "killSwitch", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, false, NOW(), NOW())`,
    id,
    input.workspaceId,
    input.tenantKey
  );
  return {
    id,
    workspaceId: input.workspaceId,
    tenantKey: input.tenantKey,
    killSwitch: false,
  };
}

export async function setKillSwitch(
  workspaceId: string,
  enabled: boolean
): Promise<void> {
  const updated = await prisma.$executeRawUnsafe(
    `UPDATE "StudioWorkspaceBinding"
     SET "killSwitch" = $2, "updatedAt" = NOW()
     WHERE "workspaceId" = $1`,
    workspaceId,
    enabled
  );
  if (!updated) {
    throw new Error(
      "No StudioWorkspaceBinding for this workspace. Run the provision script first."
    );
  }
}

export async function getMeta(
  workspaceId: string,
  automationId: string
): Promise<AutomationMeta | null> {
  const rows = await prisma.$queryRawUnsafe<AutomationMeta[]>(
    `SELECT id, "workspaceId", "automationId", origin, "archivedAt"
     FROM "StudioAutomationMeta"
     WHERE "workspaceId" = $1 AND "automationId" = $2 LIMIT 1`,
    workspaceId,
    automationId
  );
  return rows[0] ?? null;
}

export async function listMeta(
  workspaceId: string
): Promise<AutomationMeta[]> {
  return prisma.$queryRawUnsafe<AutomationMeta[]>(
    `SELECT id, "workspaceId", "automationId", origin, "archivedAt"
     FROM "StudioAutomationMeta" WHERE "workspaceId" = $1`,
    workspaceId
  );
}

export async function upsertMeta(input: {
  workspaceId: string;
  automationId: string;
  origin?: string;
  archivedAt?: Date | null;
}): Promise<AutomationMeta> {
  const existing = await getMeta(input.workspaceId, input.automationId);
  if (existing) {
    const origin = input.origin ?? existing.origin;
    const archivedAt =
      input.archivedAt === undefined ? existing.archivedAt : input.archivedAt;
    await prisma.$executeRawUnsafe(
      `UPDATE "StudioAutomationMeta"
       SET origin = $3, "archivedAt" = $4, "updatedAt" = NOW()
       WHERE "workspaceId" = $1 AND "automationId" = $2`,
      input.workspaceId,
      input.automationId,
      origin,
      archivedAt
    );
    return { ...existing, origin, archivedAt };
  }
  const id = newId();
  const origin = input.origin ?? "studio";
  const archivedAt = input.archivedAt ?? null;
  await prisma.$executeRawUnsafe(
    `INSERT INTO "StudioAutomationMeta"
      (id, "workspaceId", "automationId", origin, "archivedAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, NOW(), NOW())`,
    id,
    input.workspaceId,
    input.automationId,
    origin,
    archivedAt
  );
  return {
    id,
    workspaceId: input.workspaceId,
    automationId: input.automationId,
    origin,
    archivedAt,
  };
}

export async function recordAudit(input: {
  workspaceId: string;
  automationId?: string | null;
  actor: string;
  action: string;
  before?: unknown;
  after?: unknown;
}): Promise<void> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "StudioAuditEvent"
      (id, "workspaceId", "automationId", actor, action, "before", "after", "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, NOW())`,
    newId(),
    input.workspaceId,
    input.automationId ?? null,
    input.actor,
    input.action,
    JSON.stringify(input.before ?? null),
    JSON.stringify(input.after ?? null)
  );
}

export async function listAudit(
  workspaceId: string,
  opts: { automationId?: string; limit?: number } = {}
): Promise<AuditEvent[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  if (opts.automationId) {
    return prisma.$queryRawUnsafe<AuditEvent[]>(
      `SELECT id, "workspaceId", "automationId", actor, action, "before", "after", "createdAt"
       FROM "StudioAuditEvent"
       WHERE "workspaceId" = $1 AND "automationId" = $2
       ORDER BY "createdAt" DESC LIMIT $3`,
      workspaceId,
      opts.automationId,
      limit
    );
  }
  return prisma.$queryRawUnsafe<AuditEvent[]>(
    `SELECT id, "workspaceId", "automationId", actor, action, "before", "after", "createdAt"
     FROM "StudioAuditEvent"
     WHERE "workspaceId" = $1
     ORDER BY "createdAt" DESC LIMIT $2`,
    workspaceId,
    limit
  );
}

export async function nextVersionNumber(
  workspaceId: string,
  automationId: string
): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<{ version: number }[]>(
    `SELECT COALESCE(MAX(version), 0) AS version
     FROM "StudioAutomationVersion"
     WHERE "workspaceId" = $1 AND "automationId" = $2`,
    workspaceId,
    automationId
  );
  return (rows[0]?.version ?? 0) + 1;
}

export async function recordVersion(input: {
  workspaceId: string;
  automationId: string;
  snapshot: unknown;
  actor: string;
}): Promise<FlowVersion> {
  const version = await nextVersionNumber(input.workspaceId, input.automationId);
  const id = newId();
  const createdAt = new Date();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "StudioAutomationVersion"
      (id, "workspaceId", "automationId", version, snapshot, actor, "createdAt")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    id,
    input.workspaceId,
    input.automationId,
    version,
    JSON.stringify(input.snapshot),
    input.actor,
    createdAt
  );
  return {
    id,
    workspaceId: input.workspaceId,
    automationId: input.automationId,
    version,
    snapshot: input.snapshot,
    actor: input.actor,
    createdAt,
  };
}

export async function listVersions(
  workspaceId: string,
  automationId: string
): Promise<FlowVersion[]> {
  return prisma.$queryRawUnsafe<FlowVersion[]>(
    `SELECT id, "workspaceId", "automationId", version, snapshot, actor, "createdAt"
     FROM "StudioAutomationVersion"
     WHERE "workspaceId" = $1 AND "automationId" = $2
     ORDER BY version DESC`,
    workspaceId,
    automationId
  );
}
