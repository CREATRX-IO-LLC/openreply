/**
 * Studio API auth. New file — see INCENSION-OVERLAY.md.
 *
 * A bearer token from STUDIO_API_TOKEN is bound to exactly one workspace
 * (STUDIO_API_WORKSPACE_ID). The token never grants access to any other
 * workspace, including @grxnteverett's.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export type StudioAuth = {
  workspaceId: string;
  tenantKey: string | null;
  actor: string;
};

export type StudioAuthFailure = {
  error: string;
  status: number;
};

const ACTOR_RE = /^[a-zA-Z0-9._-]{1,64}$/;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function tokensEqual(provided: string, expected: string): boolean {
  const a = sha256(provided);
  const b = sha256(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function readBearer(request: NextRequest): string | null {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

export function readActor(request: NextRequest): string {
  const raw = (request.headers.get("x-studio-actor") || "").trim();
  return ACTOR_RE.test(raw) ? raw : "amanda";
}

/**
 * Resolve the caller. On success the workspace id comes ONLY from env,
 * never from the request path or body.
 */
export function authenticateStudioRequest(
  request: NextRequest
): StudioAuth | StudioAuthFailure {
  const expected = process.env.STUDIO_API_TOKEN;
  const workspaceId = process.env.STUDIO_API_WORKSPACE_ID?.trim();
  if (!expected || !workspaceId) {
    return {
      error:
        "Studio API is not configured. Set STUDIO_API_TOKEN and STUDIO_API_WORKSPACE_ID.",
      status: 503,
    };
  }

  const provided = readBearer(request);
  if (!provided || !tokensEqual(provided, expected)) {
    return { error: "Unauthorized", status: 401 };
  }

  const tenantKey = process.env.STUDIO_API_TENANT?.trim() || null;
  return { workspaceId, tenantKey, actor: readActor(request) };
}

export function isAuthFailure(
  value: StudioAuth | StudioAuthFailure
): value is StudioAuthFailure {
  return "status" in value && "error" in value && !("workspaceId" in value);
}
