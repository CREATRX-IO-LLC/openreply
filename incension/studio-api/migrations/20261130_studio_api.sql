-- Studio API tables for Amanda's Studio.
-- Additive. Does not alter existing Workspace, Automation, or DM tables.
-- Grant runs this by hand against the target database. Do not use
-- `prisma migrate deploy` on production until this PR is reviewed.
-- See incension/studio-api/README.md.

CREATE TABLE IF NOT EXISTS "StudioWorkspaceBinding" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "tenantKey" TEXT NOT NULL,
    "killSwitch" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StudioWorkspaceBinding_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioWorkspaceBinding_workspaceId_key"
    ON "StudioWorkspaceBinding"("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "StudioWorkspaceBinding_tenantKey_key"
    ON "StudioWorkspaceBinding"("tenantKey");

ALTER TABLE "StudioWorkspaceBinding"
    DROP CONSTRAINT IF EXISTS "StudioWorkspaceBinding_workspaceId_fkey";
ALTER TABLE "StudioWorkspaceBinding"
    ADD CONSTRAINT "StudioWorkspaceBinding_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "StudioAutomationMeta" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'studio',
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StudioAutomationMeta_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioAutomationMeta_automationId_key"
    ON "StudioAutomationMeta"("automationId");
CREATE INDEX IF NOT EXISTS "StudioAutomationMeta_workspaceId_idx"
    ON "StudioAutomationMeta"("workspaceId");

ALTER TABLE "StudioAutomationMeta"
    DROP CONSTRAINT IF EXISTS "StudioAutomationMeta_workspaceId_fkey";
ALTER TABLE "StudioAutomationMeta"
    ADD CONSTRAINT "StudioAutomationMeta_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudioAutomationMeta"
    DROP CONSTRAINT IF EXISTS "StudioAutomationMeta_automationId_fkey";
ALTER TABLE "StudioAutomationMeta"
    ADD CONSTRAINT "StudioAutomationMeta_automationId_fkey"
    FOREIGN KEY ("automationId") REFERENCES "Automation"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "StudioAuditEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "automationId" TEXT,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudioAuditEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "StudioAuditEvent_workspaceId_createdAt_idx"
    ON "StudioAuditEvent"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "StudioAuditEvent_automationId_idx"
    ON "StudioAuditEvent"("automationId");

ALTER TABLE "StudioAuditEvent"
    DROP CONSTRAINT IF EXISTS "StudioAuditEvent_workspaceId_fkey";
ALTER TABLE "StudioAuditEvent"
    ADD CONSTRAINT "StudioAuditEvent_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "StudioAutomationVersion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudioAutomationVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StudioAutomationVersion_automationId_version_key"
    ON "StudioAutomationVersion"("automationId", "version");
CREATE INDEX IF NOT EXISTS "StudioAutomationVersion_workspaceId_idx"
    ON "StudioAutomationVersion"("workspaceId");

ALTER TABLE "StudioAutomationVersion"
    DROP CONSTRAINT IF EXISTS "StudioAutomationVersion_workspaceId_fkey";
ALTER TABLE "StudioAutomationVersion"
    ADD CONSTRAINT "StudioAutomationVersion_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudioAutomationVersion"
    DROP CONSTRAINT IF EXISTS "StudioAutomationVersion_automationId_fkey";
ALTER TABLE "StudioAutomationVersion"
    ADD CONSTRAINT "StudioAutomationVersion_automationId_fkey"
    FOREIGN KEY ("automationId") REFERENCES "Automation"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
