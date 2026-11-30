import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("ioredis", () => {
  const Redis = vi.fn();
  return { default: Redis };
});

import {
  RedisNotConfiguredError,
  assertRedisConfigured,
  isRedisConfigured,
} from "../incension/ops/redis";
import { safeCallbackUrl } from "../incension/auth/login-routes";
import { getWorkerAlerts, getWorkerHealth } from "../lib/ops/worker-health";
import { getRedisConnection } from "../lib/queue/client";

beforeEach(() => {
  vi.unstubAllEnvs();
});

describe("isRedisConfigured", () => {
  it("is false when REDIS_URL is missing or blank", () => {
    expect(isRedisConfigured()).toBe(false);
    vi.stubEnv("REDIS_URL", "   ");
    expect(isRedisConfigured()).toBe(false);
  });

  it("is true when REDIS_URL is set", () => {
    vi.stubEnv("REDIS_URL", "redis://example.internal:6379");
    expect(isRedisConfigured()).toBe(true);
  });
});

describe("assertRedisConfigured / getRedisConnection", () => {
  it("throws immediately without hanging on localhost", () => {
    vi.stubEnv("REDIS_URL", "");
    expect(() => assertRedisConfigured()).toThrow(RedisNotConfiguredError);
    const start = Date.now();
    expect(() => getRedisConnection()).toThrow(RedisNotConfiguredError);
    expect(Date.now() - start).toBeLessThan(50);
  });
});

describe("worker health without Redis", () => {
  it("returns an unhealthy status immediately", async () => {
    vi.stubEnv("REDIS_URL", "");
    const start = Date.now();
    await expect(getWorkerHealth()).resolves.toEqual({
      healthy: false,
      heartbeat: null,
      ageMs: null,
    });
    await expect(getWorkerAlerts()).resolves.toEqual([]);
    expect(Date.now() - start).toBeLessThan(50);
  });
});

describe("safeCallbackUrl", () => {
  it("allows same-origin paths and rejects open redirects", () => {
    expect(safeCallbackUrl("/dashboard")).toBe("/dashboard");
    expect(safeCallbackUrl("/campaigns/new")).toBe("/campaigns/new");
    expect(safeCallbackUrl("https://evil.example/phish")).toBe("/dashboard");
    expect(safeCallbackUrl("//evil.example")).toBe("/dashboard");
    expect(safeCallbackUrl("\\evil")).toBe("/dashboard");
    expect(safeCallbackUrl("")).toBe("/dashboard");
  });
});
