import { NextResponse } from "next/server";
import { isRedisConfigured } from "@/incension/ops/redis";
import { getWorkerHealth } from "@/lib/ops/worker-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!isRedisConfigured()) {
    return NextResponse.json(
      { connected: false, reason: "REDIS_URL is not set" },
      { status: 200 }
    );
  }

  try {
    const health = await getWorkerHealth();
    return NextResponse.json({
      connected: health.healthy,
      reason: health.healthy ? undefined : "worker unhealthy",
    });
  } catch {
    return NextResponse.json(
      { connected: false, reason: "worker check failed" },
      { status: 200 }
    );
  }
}
