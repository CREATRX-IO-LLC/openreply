import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

type Binding = {
  id: string;
  workspaceId: string;
  tenantKey: string;
  killSwitch: boolean;
};

type Meta = {
  id: string;
  workspaceId: string;
  automationId: string;
  origin: string;
  archivedAt: Date | null;
};

const { state } = vi.hoisted(() => {
  const state = {
    workspaces: new Map<
      string,
      {
        id: string;
        name: string;
        instagramAccounts: { id: string; username: string; connectedAt: Date }[];
      }
    >(),
    automations: [] as any[],
    links: [] as any[],
    dmLogs: [] as any[],
    clicks: [] as any[],
    bindings: new Map<string, Binding>(),
    metas: new Map<string, Meta>(),
    audit: [] as any[],
    versions: [] as any[],
    idSeq: 1,
  };
  return { state };
});

function nextId(prefix: string) {
  state.idSeq += 1;
  return `${prefix}_${state.idSeq}`;
}

vi.mock("@/lib/reports/share", () => ({
  generateReportShareSlug: () => "share_test",
}));

vi.mock("@/lib/tracking/server", () => ({
  generateTrackedLinkSlug: () => nextId("slug"),
}));

vi.mock("@/incension/studio-api/tables", () => {
  return {
    getBinding: async (workspaceId: string) => state.bindings.get(workspaceId) ?? null,
    getBindingByTenant: async (tenantKey: string) =>
      [...state.bindings.values()].find((row) => row.tenantKey === tenantKey) ?? null,
    upsertBinding: async (input: { workspaceId: string; tenantKey: string }) => {
      const existing = state.bindings.get(input.workspaceId);
      const row: Binding = existing
        ? { ...existing, tenantKey: input.tenantKey }
        : {
            id: nextId("bind"),
            workspaceId: input.workspaceId,
            tenantKey: input.tenantKey,
            killSwitch: false,
          };
      state.bindings.set(input.workspaceId, row);
      return row;
    },
    setKillSwitch: async (workspaceId: string, enabled: boolean) => {
      const existing = state.bindings.get(workspaceId);
      if (!existing) throw new Error("No StudioWorkspaceBinding for this workspace.");
      state.bindings.set(workspaceId, { ...existing, killSwitch: enabled });
    },
    getMeta: async (workspaceId: string, automationId: string) => {
      const row = state.metas.get(automationId);
      return row && row.workspaceId === workspaceId ? row : null;
    },
    listMeta: async (workspaceId: string) =>
      [...state.metas.values()].filter((row) => row.workspaceId === workspaceId),
    upsertMeta: async (input: {
      workspaceId: string;
      automationId: string;
      origin?: string;
      archivedAt?: Date | null;
    }) => {
      const existing = state.metas.get(input.automationId);
      const row: Meta = {
        id: existing?.id ?? nextId("meta"),
        workspaceId: input.workspaceId,
        automationId: input.automationId,
        origin: input.origin ?? existing?.origin ?? "studio",
        archivedAt:
          input.archivedAt === undefined ? existing?.archivedAt ?? null : input.archivedAt,
      };
      state.metas.set(input.automationId, row);
      return row;
    },
    recordAudit: async (input: Record<string, unknown>) => {
      state.audit.push({ id: nextId("audit"), createdAt: new Date(), ...input });
    },
    listAudit: async (workspaceId: string, opts: { automationId?: string; limit?: number } = {}) =>
      state.audit
        .filter((row) => row.workspaceId === workspaceId)
        .filter((row) => !opts.automationId || row.automationId === opts.automationId)
        .slice(0, opts.limit ?? 50),
    recordVersion: async (input: {
      workspaceId: string;
      automationId: string;
      snapshot: unknown;
      actor: string;
    }) => {
      const version =
        state.versions.filter((row) => row.automationId === input.automationId).length + 1;
      const row = { id: nextId("ver"), version, createdAt: new Date(), ...input };
      state.versions.push(row);
      return row;
    },
    listVersions: async (workspaceId: string, automationId: string) =>
      state.versions.filter(
        (row) => row.workspaceId === workspaceId && row.automationId === automationId
      ),
  };
});

function withLinks(automation: any) {
  const links = state.links
    .filter((link) => link.automationId === automation.id)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((link) => ({
      ...link,
      _count: {
        clicks: state.clicks.filter((click) => click.trackedLinkId === link.id).length,
      },
    }));
  const account = state.workspaces
    .get(automation.workspaceId)
    ?.instagramAccounts.find((row) => row.id === automation.instagramAccountId);
  return {
    ...automation,
    instagramAccount: account ? { id: account.id, username: account.username } : null,
    trackedLinks: links,
    _count: {
      dmLogs: state.dmLogs.filter((log) => log.automationId === automation.id).length,
    },
  };
}

vi.mock("@/lib/db/client", () => {
  return {
    prisma: {
      workspace: {
        findUnique: async ({ where }: any) => state.workspaces.get(where.id) ?? null,
      },
      instagramAccount: {
        findFirst: async ({ where, orderBy }: any) => {
          const workspace = state.workspaces.get(where.workspaceId);
          const accounts = workspace?.instagramAccounts ?? [];
          if (where.id) return accounts.find((row) => row.id === where.id) ?? null;
          const sorted = [...accounts];
          if (orderBy?.connectedAt === "desc") sorted.reverse();
          return sorted[0] ?? null;
        },
      },
      automation: {
        findFirst: async ({ where }: any) => {
          const row = state.automations.find(
            (item) => item.id === where.id && item.workspaceId === where.workspaceId
          );
          return row ? withLinks(row) : null;
        },
        findMany: async ({ where }: any) =>
          state.automations
            .filter((item) => item.workspaceId === where.workspaceId)
            .map(withLinks),
        create: async ({ data }: any) => {
          const now = new Date();
          const created = {
            id: nextId("flow"),
            createdAt: now,
            updatedAt: now,
            keywords: [],
            matchAnyWord: false,
            matchAnyPost: true,
            pendingNextReel: false,
            postId: null,
            postUrl: null,
            dmTriggerEnabled: false,
            linkButtonLabel: null,
            wholeWordMatch: true,
            isActive: false,
            ...data,
            trackedLinks: undefined,
          };
          state.automations.push(created);
          for (const link of data.trackedLinks?.create ?? []) {
            state.links.push({
              id: nextId("link"),
              automationId: created.id,
              createdAt: now,
              updatedAt: now,
              ...link,
            });
          }
          return withLinks(created);
        },
        update: async ({ where, data }: any) => {
          const idx = state.automations.findIndex((item) => item.id === where.id);
          if (idx === -1) throw new Error("missing");
          state.automations[idx] = {
            ...state.automations[idx],
            ...data,
            updatedAt: new Date(),
          };
          return withLinks(state.automations[idx]);
        },
        updateMany: async ({ where, data }: any) => {
          let count = 0;
          for (const item of state.automations) {
            if (item.workspaceId !== where.workspaceId) continue;
            if (where.isActive !== undefined && item.isActive !== where.isActive) continue;
            Object.assign(item, data);
            count += 1;
          }
          return { count };
        },
        count: async ({ where }: any) =>
          state.automations.filter((item) => {
            if (item.workspaceId !== where.workspaceId) return false;
            if (where.isActive !== undefined && item.isActive !== where.isActive) return false;
            return true;
          }).length,
      },
      trackedLink: {
        findMany: async ({ where }: any) =>
          state.links
            .filter(
              (link) =>
                link.automationId === where.automationId &&
                link.workspaceId === where.workspaceId
            )
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
        create: async ({ data }: any) => {
          const row = { id: nextId("link"), createdAt: new Date(), updatedAt: new Date(), ...data };
          state.links.push(row);
          return row;
        },
        update: async ({ where, data }: any) => {
          const row = state.links.find((link) => link.id === where.id);
          if (!row) throw new Error("missing link");
          Object.assign(row, data);
          return row;
        },
        delete: async ({ where }: any) => {
          const idx = state.links.findIndex((link) => link.id === where.id);
          if (idx === -1) throw new Error("missing link");
          const [row] = state.links.splice(idx, 1);
          return row;
        },
      },
      dmLog: {
        findMany: async ({ where, take }: any) =>
          state.dmLogs
            .filter((log) => log.workspaceId === where.workspaceId)
            .slice(0, take ?? 50)
            .map((log) => ({
              ...log,
              automation: {
                name:
                  state.automations.find((item) => item.id === log.automationId)?.name ?? null,
              },
            })),
        count: async ({ where }: any) =>
          state.dmLogs.filter((log) => {
            if (log.workspaceId !== where.workspaceId) return false;
            if (where.dmSentAt?.gte && (!log.dmSentAt || log.dmSentAt < where.dmSentAt.gte))
              return false;
            if (where.dmSentAt?.lt && log.dmSentAt && log.dmSentAt >= where.dmSentAt.lt)
              return false;
            if (where.createdAt?.gte && log.createdAt < where.createdAt.gte) return false;
            return true;
          }).length,
      },
      linkClick: {
        count: async ({ where }: any) =>
          state.clicks.filter((click) => {
            if (click.workspaceId !== where.workspaceId) return false;
            if (where.createdAt?.gte && click.createdAt < where.createdAt.gte) return false;
            if (where.createdAt?.lt && click.createdAt >= where.createdAt.lt) return false;
            return true;
          }).length,
      },
    },
  };
});

import {
  authenticateStudioRequest,
  tokensEqual,
} from "@/incension/studio-api/auth";
import { StudioApiError } from "@/incension/studio-api/errors";
import * as service from "@/incension/studio-api/service";

const AMANDA = "ws_amanda";
const GRANT = "ws_grant";
const auth = { workspaceId: AMANDA, tenantKey: "amanda-banks", actor: "amanda" };

function fakeRequest(opts: { token?: string | null; actor?: string } = {}): NextRequest {
  const headers = new Map<string, string>();
  if (opts.token) headers.set("authorization", `Bearer ${opts.token}`);
  if (opts.actor) headers.set("x-studio-actor", opts.actor);
  return { headers: { get: (key: string) => headers.get(key.toLowerCase()) ?? null } } as NextRequest;
}

function reset() {
  state.workspaces.clear();
  state.automations.length = 0;
  state.links.length = 0;
  state.dmLogs.length = 0;
  state.clicks.length = 0;
  state.bindings.clear();
  state.metas.clear();
  state.audit.length = 0;
  state.versions.length = 0;
  state.idSeq = 1;
  state.workspaces.set(AMANDA, {
    id: AMANDA,
    name: "Amanda Banks",
    instagramAccounts: [
      { id: "ig_amanda", username: "amandabanks", connectedAt: new Date() },
    ],
  });
  state.workspaces.set(GRANT, {
    id: GRANT,
    name: "Grant",
    instagramAccounts: [
      { id: "ig_grant", username: "grxnteverett", connectedAt: new Date() },
    ],
  });
}

beforeEach(() => {
  reset();
  delete process.env.STUDIO_API_TOKEN;
  delete process.env.STUDIO_API_WORKSPACE_ID;
  delete process.env.STUDIO_API_TENANT;
  delete process.env.OPEN_REPLY_TENANT;
  delete process.env.OPEN_REPLY_ALLOWED_IG_USERNAME;
});

describe("studio api auth", () => {
  it("compares tokens in a length-safe way", () => {
    expect(tokensEqual("secret", "secret")).toBe(true);
    expect(tokensEqual("secret", "other")).toBe(false);
  });

  it("returns 503 when the API is not configured", () => {
    const result = authenticateStudioRequest(fakeRequest({ token: "x" }));
    expect(result).toMatchObject({ status: 503 });
  });

  it("returns 401 for a bad bearer token", () => {
    process.env.STUDIO_API_TOKEN = "correct-token";
    process.env.STUDIO_API_WORKSPACE_ID = AMANDA;
    const result = authenticateStudioRequest(fakeRequest({ token: "wrong-token" }));
    expect(result).toMatchObject({ status: 401, error: "Unauthorized" });
  });

  it("binds a valid token to the env workspace, not a request value", () => {
    process.env.STUDIO_API_TOKEN = "correct-token";
    process.env.STUDIO_API_WORKSPACE_ID = AMANDA;
    process.env.STUDIO_API_TENANT = "amanda-banks";
    const result = authenticateStudioRequest(
      fakeRequest({ token: "correct-token", actor: "amanda" })
    );
    expect(result).toEqual({
      workspaceId: AMANDA,
      tenantKey: "amanda-banks",
      actor: "amanda",
    });
  });

  it("ignores an unsafe actor header", () => {
    process.env.STUDIO_API_TOKEN = "correct-token";
    process.env.STUDIO_API_WORKSPACE_ID = AMANDA;
    const result = authenticateStudioRequest(
      fakeRequest({ token: "correct-token", actor: "granted; drop table" })
    );
    expect(result).toMatchObject({ actor: "amanda" });
  });
});

describe("studio api workspace scoping", () => {
  it("returns Amanda's workspace and will not bind @grxnteverett", async () => {
    const view = await service.getWorkspace(auth);
    expect(view.id).toBe(AMANDA);
    expect(view.tenantKey).toBe("amanda-banks");
    expect(view.killSwitch).toBe(false);
    await expect(
      service.getWorkspace({ ...auth, workspaceId: GRANT })
    ).rejects.toThrow(/grxnteverett/);
  });

  it("404s a flow that belongs to another workspace", async () => {
    state.automations.push({
      id: "flow_grant",
      workspaceId: GRANT,
      instagramAccountId: "ig_grant",
      name: "Grant flow",
      keywords: ["link"],
      dmMessage: "hi",
      linkButtonLabel: null,
      isActive: true,
      matchAnyPost: true,
      pendingNextReel: false,
      matchAnyWord: false,
      dmTriggerEnabled: false,
      wholeWordMatch: true,
      postId: null,
      postUrl: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await expect(service.getFlow(auth, "flow_grant")).rejects.toBeInstanceOf(StudioApiError);
    await expect(service.getFlow(auth, "flow_grant")).rejects.toMatchObject({ status: 404 });
  });
});

describe("studio api flows", () => {
  const draft = {
    name: "Comment LINK",
    keywords: ["link"],
    dmMessage: "Here's the link",
    trackedDestinationUrl: "https://example.com/offer",
    linkButtonLabel: "Shop",
  };

  it("creates flows as inactive even when the body asks for isActive true", async () => {
    const flow = await service.createFlow(auth, { ...draft, isActive: true });
    expect(flow.isActive).toBe(false);
    expect(flow.status).toBe("paused");
    expect(flow.trackedDestinationUrl).toBe("https://example.com/offer");
    expect(state.automations[0].isActive).toBe(false);
    expect(state.audit.some((row) => row.action === "create")).toBe(true);
    expect(state.versions).toHaveLength(1);
  });

  it("saves agent drafts as drafts until activate", async () => {
    const flow = await service.createFlow(auth, { ...draft, origin: "agent-draft" });
    expect(flow.origin).toBe("agent-draft");
    expect(flow.status).toBe("draft");
    expect(flow.isActive).toBe(false);
    const activated = await service.activateFlow(auth, flow.id);
    expect(activated.isActive).toBe(true);
    expect(activated.status).toBe("active");
    expect(activated.origin).toBe("agent-draft");
  });

  it("blocks activate when the kill switch is on, and does not auto-resume when it is turned off", async () => {
    const flow = await service.createFlow(auth, draft);
    await service.activateFlow(auth, flow.id);
    const afterOn = await service.setWorkspaceKillSwitch(auth, true);
    expect(afterOn.killSwitch).toBe(true);
    expect(afterOn.activeFlowCount).toBe(0);
    await expect(service.activateFlow(auth, flow.id)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/Kill switch/i),
    });
    const afterOff = await service.setWorkspaceKillSwitch(auth, false);
    expect(afterOff.killSwitch).toBe(false);
    expect(afterOff.activeFlowCount).toBe(0);
    const resumed = await service.activateFlow(auth, flow.id);
    expect(resumed.isActive).toBe(true);
  });

  it("updates trigger, DM text, and CTA, and records a version", async () => {
    const flow = await service.createFlow(auth, draft);
    const updated = await service.updateFlow(auth, flow.id, {
      dmMessage: "New copy",
      keywords: ["link", "shop"],
      trackedDestinationUrl: "https://example.com/new",
    });
    expect(updated.dmMessage).toBe("New copy");
    expect(updated.keywords).toEqual(["link", "shop"]);
    expect(updated.trackedDestinationUrl).toBe("https://example.com/new");
    expect(state.versions).toHaveLength(2);
  });

  it("rejects isActive on patch so activate/pause stay explicit", async () => {
    const flow = await service.createFlow(auth, draft);
    await expect(
      service.updateFlow(auth, flow.id, { isActive: true })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("duplicates as an inactive copy and archives without deleting", async () => {
    const flow = await service.createFlow(auth, draft);
    const copy = await service.duplicateFlow(auth, flow.id);
    expect(copy.id).not.toBe(flow.id);
    expect(copy.isActive).toBe(false);
    expect(copy.name).toMatch(/^Copy of /);
    const archived = await service.archiveFlow(auth, flow.id);
    expect(archived.status).toBe("archived");
    expect(archived.isActive).toBe(false);
    const listed = await service.listFlows(auth);
    expect(listed.map((item) => item.id)).toEqual([copy.id]);
    const withArchived = await service.listFlows(auth, { includeArchived: true });
    expect(withArchived).toHaveLength(2);
  });

  it("pause-all only touches the bound workspace", async () => {
    const mine = await service.createFlow(auth, draft);
    await service.activateFlow(auth, mine.id);
    state.automations.push({
      id: "flow_grant_live",
      workspaceId: GRANT,
      instagramAccountId: "ig_grant",
      name: "Grant live",
      keywords: ["x"],
      dmMessage: "x",
      linkButtonLabel: null,
      isActive: true,
      matchAnyPost: true,
      pendingNextReel: false,
      matchAnyWord: false,
      dmTriggerEnabled: false,
      wholeWordMatch: true,
      postId: null,
      postUrl: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const result = await service.pauseAll(auth);
    expect(result.paused).toBe(1);
    expect(state.automations.find((row) => row.id === mine.id)?.isActive).toBe(false);
    expect(state.automations.find((row) => row.id === "flow_grant_live")?.isActive).toBe(true);
  });
});

describe("single-tenant lock", () => {
  it("503s when OPEN_REPLY_TENANT is set without an allowed Instagram username", async () => {
    process.env.OPEN_REPLY_TENANT = "amanda-banks";
    await expect(service.getWorkspace(auth)).rejects.toMatchObject({ status: 503 });
  });

  it("allows Amanda's account and refuses any other username, including @grxnteverett", async () => {
    process.env.OPEN_REPLY_TENANT = "amanda-banks";
    process.env.OPEN_REPLY_ALLOWED_IG_USERNAME = "amandabanks";
    const view = await service.getWorkspace(auth);
    expect(view.singleTenant).toBe(true);
    expect(view.allowedIgUsername).toBe("amandabanks");

    const grantAuth = { ...auth, workspaceId: GRANT };
    await expect(service.getWorkspace(grantAuth)).rejects.toMatchObject({ status: 403 });

    state.workspaces.get(AMANDA)!.instagramAccounts.push({
      id: "ig_other",
      username: "someoneelse",
      connectedAt: new Date(),
    });
    await expect(service.getWorkspace(auth)).rejects.toMatchObject({ status: 403 });
  });
});
