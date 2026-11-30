/**
 * Studio API business logic. New file — see INCENSION-OVERLAY.md.
 *
 * Amanda can create, edit, duplicate, archive, activate, and pause flows
 * in her bound workspace. There is no separate Open Reply UI approval step.
 * Agent-drafted flows are saved inactive until she clicks Activate.
 * The kill switch pauses every flow and blocks new activations.
 */
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { generateReportShareSlug } from "@/lib/reports/share";
import { generateTrackedLinkSlug } from "@/lib/tracking/server";
import type { StudioAuth } from "./auth";
import { StudioApiError } from "./errors";
import {
  getBinding,
  getBindingByTenant,
  getMeta,
  listAudit,
  listMeta,
  listVersions,
  recordAudit,
  recordVersion,
  setKillSwitch as persistKillSwitch,
  upsertBinding,
  upsertMeta,
} from "./tables";
import type { Flow, FlowOrigin, FlowStatus, WorkspaceView } from "./types";
import {
  assertAllowedInstagramAccounts,
  assertAllowedInstagramUsername,
  getTenantConfig,
} from "./tenant";

const originSchema = z.enum(["studio", "agent-draft"]);

const urlOrEmpty = z.union([z.string().url(), z.literal("")]).optional().nullable();

export const createFlowSchema = z.object({
  name: z.string().min(1).max(100),
  instagramAccountId: z.string().min(1).optional().nullable(),
  keywords: z.array(z.string().min(1).max(50)).max(10).optional().default([]),
  matchAnyWord: z.boolean().optional().default(false),
  matchAnyPost: z.boolean().optional(),
  pendingNextReel: z.boolean().optional().default(false),
  postId: z.string().min(1).optional().nullable(),
  postUrl: z.string().url().optional().nullable(),
  dmTriggerEnabled: z.boolean().optional().default(false),
  dmMessage: z.string().min(1).max(1000),
  linkButtonLabel: z.string().max(20).optional().nullable(),
  trackedDestinationUrl: urlOrEmpty,
  secondaryDestinationUrl: urlOrEmpty,
  secondaryButtonLabel: z.string().max(20).optional().nullable(),
  wholeWordMatch: z.boolean().optional().default(true),
  origin: originSchema.optional().default("studio"),
  // Accepted and ignored: creates are always inactive drafts.
  isActive: z.boolean().optional(),
});

export const updateFlowSchema = createFlowSchema
  .partial()
  .omit({ origin: true, isActive: true, instagramAccountId: true })
  .extend({
    name: z.string().min(1).max(100).optional(),
    dmMessage: z.string().min(1).max(1000).optional(),
  });

const flowInclude = {
  instagramAccount: { select: { id: true, username: true } },
  trackedLinks: {
    select: {
      id: true,
      slug: true,
      label: true,
      destinationUrl: true,
      createdAt: true,
      _count: { select: { clicks: true } },
    },
    orderBy: { createdAt: "asc" as const },
  },
  _count: { select: { dmLogs: true } },
};

type LoadedAutomation = Awaited<
  ReturnType<typeof prisma.automation.findFirst<{ include: typeof flowInclude }>>
>;

function statusOf(isActive: boolean, origin: FlowOrigin, archivedAt: Date | null): FlowStatus {
  if (archivedAt) return "archived";
  if (isActive) return "active";
  if (origin === "agent-draft") return "draft";
  return "paused";
}

function toFlow(
  automation: NonNullable<LoadedAutomation>,
  meta: { origin: string; archivedAt: Date | null } | null
): Flow {
  const links = [...automation.trackedLinks].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
  );
  const primary = links[0] ?? null;
  const secondary = links[1] ?? null;
  const origin: FlowOrigin = meta?.origin === "agent-draft" ? "agent-draft" : "studio";
  const archivedAt = meta?.archivedAt ?? null;
  return {
    id: automation.id,
    workspaceId: automation.workspaceId,
    name: automation.name,
    keywords: automation.keywords,
    dmMessage: automation.dmMessage,
    linkButtonLabel: automation.linkButtonLabel ?? null,
    trackedDestinationUrl: primary?.destinationUrl ?? null,
    secondaryDestinationUrl: secondary?.destinationUrl ?? null,
    secondaryButtonLabel: secondary?.label ?? null,
    isActive: automation.isActive,
    status: statusOf(automation.isActive, origin, archivedAt),
    origin,
    archivedAt: archivedAt ? archivedAt.toISOString() : null,
    postId: automation.postId ?? null,
    postUrl: automation.postUrl ?? null,
    matchAnyPost: automation.matchAnyPost,
    pendingNextReel: automation.pendingNextReel,
    matchAnyWord: automation.matchAnyWord,
    dmTriggerEnabled: automation.dmTriggerEnabled,
    wholeWordMatch: automation.wholeWordMatch,
    instagramAccount: automation.instagramAccount
      ? {
          id: automation.instagramAccount.id,
          username: automation.instagramAccount.username,
        }
      : null,
    trackedLinks: links.map((link) => ({
      id: link.id,
      slug: link.slug,
      label: link.label ?? null,
      destinationUrl: link.destinationUrl,
      clicks: link._count.clicks,
    })),
    stats: {
      dms: automation._count.dmLogs,
      clicks: links.reduce((sum, link) => sum + link._count.clicks, 0),
    },
    createdAt: automation.createdAt.toISOString(),
    updatedAt: automation.updatedAt.toISOString(),
  };
}

function snapshotOf(flow: Flow) {
  return {
    name: flow.name,
    keywords: flow.keywords,
    dmMessage: flow.dmMessage,
    linkButtonLabel: flow.linkButtonLabel,
    trackedDestinationUrl: flow.trackedDestinationUrl,
    secondaryDestinationUrl: flow.secondaryDestinationUrl,
    secondaryButtonLabel: flow.secondaryButtonLabel,
    isActive: flow.isActive,
    status: flow.status,
    origin: flow.origin,
    postId: flow.postId,
    postUrl: flow.postUrl,
    matchAnyPost: flow.matchAnyPost,
    pendingNextReel: flow.pendingNextReel,
    matchAnyWord: flow.matchAnyWord,
    dmTriggerEnabled: flow.dmTriggerEnabled,
    wholeWordMatch: flow.wholeWordMatch,
  };
}

export async function resolveWorkspace(auth: StudioAuth) {
  const workspace = await prisma.workspace.findUnique({
    where: { id: auth.workspaceId },
    select: {
      id: true,
      name: true,
      instagramAccounts: { select: { id: true, username: true } },
    },
  });
  if (!workspace) {
    throw new StudioApiError(
      404,
      "Bound workspace was not found. Create Amanda's workspace and run the provision script."
    );
  }

  const tenant = getTenantConfig();
  if (tenant.enabled && !tenant.allowedIgUsername) {
    throw new StudioApiError(
      503,
      "Single-tenant mode is on (OPEN_REPLY_TENANT) but OPEN_REPLY_ALLOWED_IG_USERNAME is not set."
    );
  }
  if (workspace.instagramAccounts.length) {
    assertAllowedInstagramAccounts(workspace.instagramAccounts);
  }

  const tenantKey = auth.tenantKey || tenant.tenantKey || "amanda-banks";
  const byTenant = await getBindingByTenant(tenantKey);
  if (byTenant && byTenant.workspaceId !== auth.workspaceId) {
    throw new StudioApiError(
      409,
      "STUDIO_API_TENANT is already bound to a different workspace."
    );
  }
  const existing = await getBinding(auth.workspaceId);
  if (existing && existing.tenantKey !== tenantKey) {
    throw new StudioApiError(
      409,
      "This workspace is bound to a different Studio tenant."
    );
  }
  const binding = existing ?? (await upsertBinding({ workspaceId: auth.workspaceId, tenantKey }));
  return { workspace, binding };
}

async function loadAutomation(workspaceId: string, id: string) {
  const automation = await prisma.automation.findFirst({
    where: { id, workspaceId },
    include: flowInclude,
  });
  if (!automation) {
    throw new StudioApiError(404, "Flow not found");
  }
  const meta = await getMeta(workspaceId, id);
  return { automation, meta, flow: toFlow(automation, meta) };
}

export async function getWorkspace(auth: StudioAuth): Promise<WorkspaceView> {
  const { workspace, binding } = await resolveWorkspace(auth);
  const [flowCount, activeFlowCount] = await Promise.all([
    prisma.automation.count({ where: { workspaceId: auth.workspaceId } }),
    prisma.automation.count({
      where: { workspaceId: auth.workspaceId, isActive: true },
    }),
  ]);
  const tenant = getTenantConfig();
  return {
    id: workspace.id,
    name: workspace.name,
    tenantKey: binding.tenantKey,
    killSwitch: binding.killSwitch,
    instagramAccounts: workspace.instagramAccounts,
    flowCount,
    activeFlowCount,
    singleTenant: tenant.enabled,
    allowedIgUsername: tenant.allowedIgUsername,
  };
}

export async function setWorkspaceKillSwitch(
  auth: StudioAuth,
  enabled: boolean
): Promise<WorkspaceView> {
  const { binding } = await resolveWorkspace(auth);
  if (enabled) {
    const paused = await prisma.automation.updateMany({
      where: { workspaceId: auth.workspaceId, isActive: true },
      data: { isActive: false },
    });
    await persistKillSwitch(auth.workspaceId, true);
    await recordAudit({
      workspaceId: auth.workspaceId,
      actor: auth.actor,
      action: "kill_switch_on",
      before: { killSwitch: binding.killSwitch, activePaused: paused.count },
      after: { killSwitch: true },
    });
  } else {
    await persistKillSwitch(auth.workspaceId, false);
    await recordAudit({
      workspaceId: auth.workspaceId,
      actor: auth.actor,
      action: "kill_switch_off",
      before: { killSwitch: binding.killSwitch },
      after: { killSwitch: false, resumed: false },
    });
  }
  return getWorkspace(auth);
}

export async function pauseAll(auth: StudioAuth): Promise<{ paused: number }> {
  await resolveWorkspace(auth);
  const paused = await prisma.automation.updateMany({
    where: { workspaceId: auth.workspaceId, isActive: true },
    data: { isActive: false },
  });
  await recordAudit({
    workspaceId: auth.workspaceId,
    actor: auth.actor,
    action: "pause_all",
    after: { paused: paused.count },
  });
  return { paused: paused.count };
}

export async function listFlows(
  auth: StudioAuth,
  opts: { includeArchived?: boolean } = {}
): Promise<Flow[]> {
  await resolveWorkspace(auth);
  const automations = await prisma.automation.findMany({
    where: { workspaceId: auth.workspaceId },
    include: flowInclude,
    orderBy: { createdAt: "desc" },
  });
  const metas = await listMeta(auth.workspaceId);
  const metaById = new Map(metas.map((meta) => [meta.automationId, meta]));
  return automations
    .map((automation) => toFlow(automation, metaById.get(automation.id) ?? null))
    .filter((flow) => opts.includeArchived || flow.status !== "archived");
}

export async function getFlow(auth: StudioAuth, id: string): Promise<Flow> {
  await resolveWorkspace(auth);
  const { flow } = await loadAutomation(auth.workspaceId, id);
  return flow;
}

async function resolveInstagramAccount(
  workspaceId: string,
  requestedId?: string | null
) {
  const account = requestedId
    ? await prisma.instagramAccount.findFirst({
        where: { id: requestedId, workspaceId },
      })
    : await prisma.instagramAccount.findFirst({
        where: { workspaceId },
        orderBy: { connectedAt: "desc" },
      });
  if (!account) {
    throw new StudioApiError(
      400,
      "Connect Instagram in this workspace before creating flows."
    );
  }
  assertAllowedInstagramUsername(account.username);
  return account;
}

function triggerFields(input: {
  matchAnyPost?: boolean;
  pendingNextReel?: boolean;
  postId?: string | null;
  postUrl?: string | null;
  keywords?: string[];
  matchAnyWord?: boolean;
}) {
  const pendingNextReel = input.pendingNextReel ?? false;
  const hasPost = Boolean(input.postId);
  const matchAnyPost =
    input.matchAnyPost ?? (!pendingNextReel && !hasPost);
  const matchAnyWord = input.matchAnyWord ?? false;
  const keywords = matchAnyWord ? [] : input.keywords ?? [];
  if (!matchAnyPost && !pendingNextReel && !hasPost) {
    throw new StudioApiError(
      400,
      "Choose a post trigger: a specific post, any post, or the next reel."
    );
  }
  if (!matchAnyWord && keywords.length < 1) {
    throw new StudioApiError(
      400,
      "Add at least one keyword, or set matchAnyWord to true."
    );
  }
  const isSpecificPost = !pendingNextReel && !matchAnyPost;
  return {
    pendingNextReel,
    matchAnyPost,
    matchAnyWord,
    keywords,
    postId: isSpecificPost ? input.postId ?? null : null,
    postUrl: isSpecificPost ? input.postUrl ?? null : null,
  };
}

function linkCreates(
  workspaceId: string,
  trackedDestinationUrl?: string | null,
  secondaryDestinationUrl?: string | null,
  secondaryButtonLabel?: string | null
) {
  const creates: {
    workspaceId: string;
    slug: string;
    label: string;
    destinationUrl: string;
  }[] = [];
  if (trackedDestinationUrl) {
    creates.push({
      workspaceId,
      slug: generateTrackedLinkSlug(),
      label: "Primary campaign link",
      destinationUrl: trackedDestinationUrl,
    });
  }
  if (secondaryDestinationUrl) {
    creates.push({
      workspaceId,
      slug: generateTrackedLinkSlug(),
      label: secondaryButtonLabel?.trim() || "Open link",
      destinationUrl: secondaryDestinationUrl,
    });
  }
  return creates;
}

export async function createFlow(
  auth: StudioAuth,
  raw: unknown
): Promise<Flow> {
  await resolveWorkspace(auth);
  const parsed = createFlowSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StudioApiError(400, "Invalid input", parsed.error.flatten());
  }
  const data = parsed.data;
  const account = await resolveInstagramAccount(
    auth.workspaceId,
    data.instagramAccountId
  );
  const trigger = triggerFields(data);
  const links = linkCreates(
    auth.workspaceId,
    data.trackedDestinationUrl,
    data.secondaryDestinationUrl,
    data.secondaryButtonLabel
  );
  const origin: FlowOrigin = data.origin;

  const created = await prisma.automation.create({
    data: {
      name: data.name,
      ...trigger,
      dmTriggerEnabled: data.dmTriggerEnabled,
      dmMessage: data.dmMessage,
      linkButtonLabel: data.linkButtonLabel || null,
      wholeWordMatch: data.wholeWordMatch,
      isActive: false,
      workspaceId: auth.workspaceId,
      instagramAccountId: account.id,
      reportShareSlug: generateReportShareSlug(),
      ...(links.length > 0 ? { trackedLinks: { create: links } } : {}),
    },
    include: flowInclude,
  });

  await upsertMeta({
    workspaceId: auth.workspaceId,
    automationId: created.id,
    origin,
  });
  const flow = toFlow(created, { origin, archivedAt: null });
  await recordVersion({
    workspaceId: auth.workspaceId,
    automationId: created.id,
    snapshot: snapshotOf(flow),
    actor: auth.actor,
  });
  await recordAudit({
    workspaceId: auth.workspaceId,
    automationId: created.id,
    actor: auth.actor,
    action: "create",
    after: snapshotOf(flow),
  });
  return flow;
}

async function syncPrimaryAndSecondaryLinks(
  workspaceId: string,
  automationId: string,
  input: {
    trackedDestinationUrl?: string | null;
    secondaryDestinationUrl?: string | null;
    secondaryButtonLabel?: string | null;
  }
) {
  const existing = await prisma.trackedLink.findMany({
    where: { automationId, workspaceId },
    orderBy: { createdAt: "asc" },
  });
  const primary = existing[0] ?? null;
  const secondary = existing[1] ?? null;

  if (input.trackedDestinationUrl !== undefined && input.trackedDestinationUrl !== null) {
    if (input.trackedDestinationUrl === "") {
      if (primary) await prisma.trackedLink.delete({ where: { id: primary.id } });
    } else if (primary) {
      await prisma.trackedLink.update({
        where: { id: primary.id },
        data: { destinationUrl: input.trackedDestinationUrl },
      });
    } else {
      await prisma.trackedLink.create({
        data: {
          workspaceId,
          automationId,
          slug: generateTrackedLinkSlug(),
          label: "Primary campaign link",
          destinationUrl: input.trackedDestinationUrl,
        },
      });
    }
  }

  if (input.secondaryDestinationUrl !== undefined && input.secondaryDestinationUrl !== null) {
    if (input.secondaryDestinationUrl === "") {
      if (secondary) await prisma.trackedLink.delete({ where: { id: secondary.id } });
    } else if (secondary) {
      await prisma.trackedLink.update({
        where: { id: secondary.id },
        data: {
          destinationUrl: input.secondaryDestinationUrl,
          ...(input.secondaryButtonLabel
            ? { label: input.secondaryButtonLabel }
            : {}),
        },
      });
    } else {
      await prisma.trackedLink.create({
        data: {
          workspaceId,
          automationId,
          slug: generateTrackedLinkSlug(),
          label: input.secondaryButtonLabel?.trim() || "Open link",
          destinationUrl: input.secondaryDestinationUrl,
        },
      });
    }
  }
}

export async function updateFlow(
  auth: StudioAuth,
  id: string,
  raw: unknown
): Promise<Flow> {
  await resolveWorkspace(auth);
  if (raw && typeof raw === "object" && "isActive" in (raw as object)) {
    throw new StudioApiError(
      400,
      "Use /activate or /pause to change a flow's active state."
    );
  }
  const parsed = updateFlowSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StudioApiError(400, "Invalid input", parsed.error.flatten());
  }
  const { flow: before, meta, automation } = await loadAutomation(
    auth.workspaceId,
    id
  );
  if (before.status === "archived") {
    throw new StudioApiError(409, "Archived flows cannot be edited. Duplicate one instead.");
  }

  const data = parsed.data;
  const trigger =
    data.matchAnyPost !== undefined ||
    data.pendingNextReel !== undefined ||
    data.postId !== undefined ||
    data.matchAnyWord !== undefined ||
    data.keywords !== undefined
      ? triggerFields({
          matchAnyPost: data.matchAnyPost ?? automation.matchAnyPost,
          pendingNextReel: data.pendingNextReel ?? automation.pendingNextReel,
          postId: data.postId === undefined ? automation.postId : data.postId,
          postUrl: data.postUrl === undefined ? automation.postUrl : data.postUrl,
          keywords: data.keywords ?? automation.keywords,
          matchAnyWord: data.matchAnyWord ?? automation.matchAnyWord,
        })
      : {};

  await prisma.automation.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...trigger,
      ...(data.dmTriggerEnabled !== undefined
        ? { dmTriggerEnabled: data.dmTriggerEnabled }
        : {}),
      ...(data.dmMessage !== undefined ? { dmMessage: data.dmMessage } : {}),
      ...(data.linkButtonLabel !== undefined
        ? { linkButtonLabel: data.linkButtonLabel || null }
        : {}),
      ...(data.wholeWordMatch !== undefined
        ? { wholeWordMatch: data.wholeWordMatch }
        : {}),
    },
  });

  await syncPrimaryAndSecondaryLinks(auth.workspaceId, id, data);

  const { flow: after } = await loadAutomation(auth.workspaceId, id);
  await recordVersion({
    workspaceId: auth.workspaceId,
    automationId: id,
    snapshot: snapshotOf(after),
    actor: auth.actor,
  });
  await recordAudit({
    workspaceId: auth.workspaceId,
    automationId: id,
    actor: auth.actor,
    action: "update",
    before: snapshotOf(before),
    after: snapshotOf(after),
  });
  return after;
}

export async function duplicateFlow(auth: StudioAuth, id: string): Promise<Flow> {
  await resolveWorkspace(auth);
  const { flow, automation } = await loadAutomation(auth.workspaceId, id);
  const links = linkCreates(
    auth.workspaceId,
    flow.trackedDestinationUrl,
    flow.secondaryDestinationUrl,
    flow.secondaryButtonLabel
  );
  const created = await prisma.automation.create({
    data: {
      name: flow.name.startsWith("Copy of ") ? flow.name : `Copy of ${flow.name}`,
      keywords: automation.keywords,
      matchAnyWord: automation.matchAnyWord,
      matchAnyPost: automation.matchAnyPost,
      pendingNextReel: automation.pendingNextReel,
      postId: automation.postId,
      postUrl: automation.postUrl,
      dmTriggerEnabled: automation.dmTriggerEnabled,
      dmMessage: automation.dmMessage,
      linkButtonLabel: automation.linkButtonLabel,
      wholeWordMatch: automation.wholeWordMatch,
      isActive: false,
      workspaceId: auth.workspaceId,
      instagramAccountId: automation.instagramAccountId,
      reportShareSlug: generateReportShareSlug(),
      ...(links.length > 0 ? { trackedLinks: { create: links } } : {}),
    },
    include: flowInclude,
  });
  await upsertMeta({
    workspaceId: auth.workspaceId,
    automationId: created.id,
    origin: "studio",
  });
  const copy = toFlow(created, { origin: "studio", archivedAt: null });
  await recordVersion({
    workspaceId: auth.workspaceId,
    automationId: created.id,
    snapshot: snapshotOf(copy),
    actor: auth.actor,
  });
  await recordAudit({
    workspaceId: auth.workspaceId,
    automationId: created.id,
    actor: auth.actor,
    action: "duplicate",
    before: { sourceId: id },
    after: snapshotOf(copy),
  });
  return copy;
}

export async function archiveFlow(auth: StudioAuth, id: string): Promise<Flow> {
  await resolveWorkspace(auth);
  const { flow } = await loadAutomation(auth.workspaceId, id);
  await prisma.automation.update({
    where: { id },
    data: { isActive: false },
  });
  const archivedAt = new Date();
  await upsertMeta({
    workspaceId: auth.workspaceId,
    automationId: id,
    origin: flow.origin,
    archivedAt,
  });
  const after = { ...flow, isActive: false, status: "archived" as const, archivedAt: archivedAt.toISOString() };
  await recordAudit({
    workspaceId: auth.workspaceId,
    automationId: id,
    actor: auth.actor,
    action: "archive",
    before: snapshotOf(flow),
    after: snapshotOf(after),
  });
  return after;
}

export async function activateFlow(auth: StudioAuth, id: string): Promise<Flow> {
  const { binding } = await resolveWorkspace(auth);
  if (binding.killSwitch) {
    throw new StudioApiError(
      409,
      "Kill switch is on. Turn it off before activating a flow."
    );
  }
  const { flow, meta } = await loadAutomation(auth.workspaceId, id);
  if (flow.status === "archived") {
    throw new StudioApiError(409, "Archived flows cannot be activated.");
  }
  await prisma.automation.update({
    where: { id },
    data: { isActive: true },
  });
  // Leave origin as agent-draft so history is preserved; status becomes active.
  const { flow: after } = await loadAutomation(auth.workspaceId, id);
  await recordVersion({
    workspaceId: auth.workspaceId,
    automationId: id,
    snapshot: snapshotOf({ ...after, isActive: true, status: "active" }),
    actor: auth.actor,
  });
  await recordAudit({
    workspaceId: auth.workspaceId,
    automationId: id,
    actor: auth.actor,
    action: "activate",
    before: snapshotOf(flow),
    after: snapshotOf({ ...after, isActive: true, status: "active" }),
  });
  return { ...after, isActive: true, status: "active" };
}

export async function pauseFlow(auth: StudioAuth, id: string): Promise<Flow> {
  await resolveWorkspace(auth);
  const { flow } = await loadAutomation(auth.workspaceId, id);
  if (flow.status === "archived") {
    throw new StudioApiError(409, "Archived flows are already inactive.");
  }
  await prisma.automation.update({
    where: { id },
    data: { isActive: false },
  });
  const after = {
    ...flow,
    isActive: false,
    status: (flow.origin === "agent-draft" ? "draft" : "paused") as FlowStatus,
  };
  await recordAudit({
    workspaceId: auth.workspaceId,
    automationId: id,
    actor: auth.actor,
    action: "pause",
    before: snapshotOf(flow),
    after: snapshotOf(after),
  });
  return after;
}

export async function getFlowVersions(auth: StudioAuth, id: string) {
  await resolveWorkspace(auth);
  await loadAutomation(auth.workspaceId, id);
  return listVersions(auth.workspaceId, id);
}

export async function getEvents(
  auth: StudioAuth,
  opts: { limit?: number } = {}
) {
  await resolveWorkspace(auth);
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const logs = await prisma.dmLog.findMany({
    where: { workspaceId: auth.workspaceId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      automationId: true,
      commenterName: true,
      commentText: true,
      commentId: true,
      mediaId: true,
      matchedKeyword: true,
      status: true,
      dmSentAt: true,
      createdAt: true,
      automation: { select: { name: true } },
    },
  });
  return logs.map((log) => ({
    id: log.id,
    type: "dm",
    flowId: log.automationId,
    flowName: log.automation?.name ?? null,
    commenterName: log.commenterName,
    commentText: log.commentText,
    commentId: log.commentId,
    mediaId: log.mediaId,
    matchedKeyword: log.matchedKeyword,
    status: log.status,
    dmSentAt: log.dmSentAt ? log.dmSentAt.toISOString() : null,
    createdAt: log.createdAt.toISOString(),
  }));
}

export async function getStats(auth: StudioAuth) {
  await resolveWorkspace(auth);
  const now = new Date();
  const start7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const start14 = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [sent7, sentPrev, comments7, clicks7, clicksPrev, active, total] =
    await Promise.all([
      prisma.dmLog.count({
        where: {
          workspaceId: auth.workspaceId,
          dmSentAt: { gte: start7 },
        },
      }),
      prisma.dmLog.count({
        where: {
          workspaceId: auth.workspaceId,
          dmSentAt: { gte: start14, lt: start7 },
        },
      }),
      prisma.dmLog.count({
        where: { workspaceId: auth.workspaceId, createdAt: { gte: start7 } },
      }),
      prisma.linkClick.count({
        where: { workspaceId: auth.workspaceId, createdAt: { gte: start7 } },
      }),
      prisma.linkClick.count({
        where: {
          workspaceId: auth.workspaceId,
          createdAt: { gte: start14, lt: start7 },
        },
      }),
      prisma.automation.count({
        where: { workspaceId: auth.workspaceId, isActive: true },
      }),
      prisma.automation.count({ where: { workspaceId: auth.workspaceId } }),
    ]);

  return {
    windowDays: 7,
    dmsSent: sent7,
    dmsSentPrevious: sentPrev,
    keywordComments: comments7,
    clicks: clicks7,
    clicksPrevious: clicksPrev,
    clickThroughRate: sent7 > 0 ? clicks7 / sent7 : 0,
    activeFlows: active,
    totalFlows: total,
  };
}

export async function getAudit(
  auth: StudioAuth,
  opts: { automationId?: string; limit?: number } = {}
) {
  await resolveWorkspace(auth);
  if (opts.automationId) {
    await loadAutomation(auth.workspaceId, opts.automationId);
  }
  return listAudit(auth.workspaceId, opts);
}
