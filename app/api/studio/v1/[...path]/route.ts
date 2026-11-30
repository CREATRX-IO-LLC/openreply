/**
 * Studio API routes: /api/studio/v1/*
 * New file — see INCENSION-OVERLAY.md.
 *
 * Bearer token (STUDIO_API_TOKEN) is bound to STUDIO_API_WORKSPACE_ID.
 * Amanda can manage her flows here; there is no Open Reply UI approval gate.
 */
import { NextRequest } from "next/server";
import {
  authenticateStudioRequest,
  isAuthFailure,
} from "@/incension/studio-api/auth";
import { fromError, jsonError, jsonOk } from "@/incension/studio-api/http";
import * as service from "@/incension/studio-api/service";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

function match(path: string[], pattern: string): Record<string, string> | null {
  const parts = pattern.split("/").filter(Boolean);
  if (parts.length !== path.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i].startsWith(":")) {
      params[parts[i].slice(1)] = path[i];
    } else if (parts[i] !== path[i]) {
      return null;
    }
  }
  return params;
}

async function dispatch(request: NextRequest, method: string, path: string[]) {
  const auth = authenticateStudioRequest(request);
  if (isAuthFailure(auth)) {
    return jsonError(auth.status, auth.error);
  }

  try {
    if (method === "GET" && match(path, "health")) {
      const workspace = await service.getWorkspace(auth);
      return jsonOk({ ok: true, workspaceId: workspace.id, tenantKey: workspace.tenantKey });
    }
    if (method === "GET" && match(path, "workspace")) {
      return jsonOk(await service.getWorkspace(auth));
    }
    if (method === "POST" && match(path, "workspace/kill-switch")) {
      const body = await request.json().catch(() => ({}));
      if (typeof (body as { enabled?: unknown }).enabled !== "boolean") {
        return jsonError(400, "Send { enabled: true | false }");
      }
      return jsonOk(await service.setWorkspaceKillSwitch(auth, (body as { enabled: boolean }).enabled));
    }
    if (method === "POST" && match(path, "workspace/pause-all")) {
      return jsonOk(await service.pauseAll(auth));
    }
    if (method === "GET" && match(path, "flows")) {
      const includeArchived =
        request.nextUrl.searchParams.get("includeArchived") === "true";
      return jsonOk(await service.listFlows(auth, { includeArchived }));
    }
    if (method === "POST" && match(path, "flows")) {
      const body = await request.json().catch(() => ({}));
      return jsonOk(await service.createFlow(auth, body), 201);
    }

    const flowGet = match(path, "flows/:id");
    if (method === "GET" && flowGet) {
      return jsonOk(await service.getFlow(auth, flowGet.id));
    }
    if (method === "PATCH" && flowGet) {
      const body = await request.json().catch(() => ({}));
      return jsonOk(await service.updateFlow(auth, flowGet.id, body));
    }

    const dup = match(path, "flows/:id/duplicate");
    if (method === "POST" && dup) {
      return jsonOk(await service.duplicateFlow(auth, dup.id), 201);
    }
    const archive = match(path, "flows/:id/archive");
    if (method === "POST" && archive) {
      return jsonOk(await service.archiveFlow(auth, archive.id));
    }
    const activate = match(path, "flows/:id/activate");
    if (method === "POST" && activate) {
      return jsonOk(await service.activateFlow(auth, activate.id));
    }
    const pause = match(path, "flows/:id/pause");
    if (method === "POST" && pause) {
      return jsonOk(await service.pauseFlow(auth, pause.id));
    }
    const versions = match(path, "flows/:id/versions");
    if (method === "GET" && versions) {
      return jsonOk(await service.getFlowVersions(auth, versions.id));
    }

    if (method === "GET" && match(path, "events")) {
      const limit = Number(request.nextUrl.searchParams.get("limit") ?? "50");
      return jsonOk(await service.getEvents(auth, { limit: Number.isFinite(limit) ? limit : 50 }));
    }
    if (method === "GET" && match(path, "stats")) {
      return jsonOk(await service.getStats(auth));
    }
    if (method === "GET" && match(path, "audit")) {
      const limit = Number(request.nextUrl.searchParams.get("limit") ?? "50");
      const automationId =
        request.nextUrl.searchParams.get("flowId") ??
        request.nextUrl.searchParams.get("automationId") ??
        undefined;
      return jsonOk(
        await service.getAudit(auth, {
          automationId,
          limit: Number.isFinite(limit) ? limit : 50,
        })
      );
    }

    return jsonError(404, "Not found");
  } catch (error) {
    return fromError(error);
  }
}

export async function GET(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return dispatch(request, "GET", path ?? []);
}

export async function POST(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return dispatch(request, "POST", path ?? []);
}

export async function PATCH(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return dispatch(request, "PATCH", path ?? []);
}
