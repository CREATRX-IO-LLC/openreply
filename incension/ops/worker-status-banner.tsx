"use client";

import { useEffect, useState } from "react";

/**
 * Shown in the dashboard chrome when Redis / the automations worker is
 * unavailable. The status endpoint returns immediately if REDIS_URL is unset,
 * so the rest of the dashboard can render without waiting on localhost:6379.
 */
export function WorkerStatusBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);

    fetch("/api/incension/worker-status", { signal: controller.signal })
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled && data?.connected === false) {
          setVisible(true);
        }
      })
      .catch(() => {
        if (!cancelled) setVisible(true);
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      className="mx-3 mb-3 rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-100"
    >
      automations worker not connected
    </div>
  );
}
