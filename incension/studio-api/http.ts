import { NextResponse } from "next/server";
import { StudioApiError } from "./errors";

export function jsonOk(data: unknown, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

export function jsonError(status: number, error: string, details?: unknown) {
  return NextResponse.json(
    details !== undefined ? { success: false, error, details } : { success: false, error },
    { status }
  );
}

export function fromError(error: unknown) {
  if (error instanceof StudioApiError) {
    return jsonError(error.status, error.message, error.details);
  }
  const message = error instanceof Error ? error.message : "Internal error";
  if (message.includes("StudioWorkspaceBinding")) {
    return jsonError(
      503,
      "Studio API tables are missing. Run incension/studio-api/migrations/20261130_studio_api.sql first."
    );
  }
  console.error("[studio-api]", error);
  return jsonError(500, "Internal error");
}
