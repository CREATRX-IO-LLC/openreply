/**
 * Single-tenant lock for a standalone Amanda-only Open Reply deploy.
 * New file — see INCENSION-OVERLAY.md.
 *
 * When OPEN_REPLY_TENANT is set (for Amanda: amanda-banks), this process is
 * locked to one Instagram username and will not accept @grxnteverett or any
 * other account. This is for a separate deployment with its own database,
 * Redis, and env — not a second workspace inside dm.incension.io.
 */
import { StudioApiError } from "./errors";

const FORBIDDEN_USERNAMES = new Set(["grxnteverett"]);

export type TenantConfig = {
  enabled: boolean;
  tenantKey: string | null;
  allowedIgUsername: string | null;
};

function normalizeUsername(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().replace(/^@/, "").toLowerCase();
  return trimmed || null;
}

export function getTenantConfig(): TenantConfig {
  const tenantKey = process.env.OPEN_REPLY_TENANT?.trim() || null;
  return {
    enabled: Boolean(tenantKey),
    tenantKey,
    allowedIgUsername: normalizeUsername(
      process.env.OPEN_REPLY_ALLOWED_IG_USERNAME
    ),
  };
}

export function isForbiddenUsername(username: string): boolean {
  const normalized = normalizeUsername(username);
  return Boolean(normalized && FORBIDDEN_USERNAMES.has(normalized));
}

export function assertAllowedInstagramUsername(username: string): void {
  const normalized = normalizeUsername(username);
  if (!normalized) {
    throw new StudioApiError(400, "Instagram username is missing.");
  }
  if (isForbiddenUsername(normalized)) {
    throw new StudioApiError(
      403,
      "This Open Reply instance will not connect @grxnteverett. Use Amanda's standalone deployment and her Instagram account only."
    );
  }
  const tenant = getTenantConfig();
  if (!tenant.enabled) return;
  if (!tenant.allowedIgUsername) {
    throw new StudioApiError(
      503,
      "Single-tenant mode is on (OPEN_REPLY_TENANT) but OPEN_REPLY_ALLOWED_IG_USERNAME is not set."
    );
  }
  if (normalized !== tenant.allowedIgUsername) {
    throw new StudioApiError(
      403,
      `This Open Reply instance is locked to @${tenant.allowedIgUsername}. @${normalized} cannot be used here.`
    );
  }
}

export function assertAllowedInstagramAccounts(
  accounts: { username: string }[]
): void {
  for (const account of accounts) {
    assertAllowedInstagramUsername(account.username);
  }
  const tenant = getTenantConfig();
  if (tenant.enabled && tenant.allowedIgUsername && accounts.length > 1) {
    throw new StudioApiError(
      403,
      "This Open Reply instance is single-tenant and already has an Instagram account connected."
    );
  }
}
