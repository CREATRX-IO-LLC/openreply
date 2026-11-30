/**
 * Instagram API with Unified Login (Facebook Login for Business).
 *
 * New apps no longer get "API setup with Instagram login". They use
 * facebook.com/dialog/oauth + a config_id, a Business Integration System
 * User Access Token, and graph.facebook.com — not instagram.com/oauth or
 * graph.instagram.com. See:
 * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started
 *
 * Enabled when META_LOGIN_CONFIG_ID is set. When it is unset, Open Reply
 * keeps the existing Instagram Login flow (Grant's dm.incension.io app).
 */
import { getMetaGraphApiVersion, requireEnv } from "@/lib/env";
import { StudioApiError } from "@/incension/studio-api/errors";
import {
  assertAllowedInstagramUsername,
  getTenantConfig,
  isForbiddenUsername,
} from "@/incension/studio-api/tenant";

export const META_LOGIN_CONFIG_ID_ENV = "META_LOGIN_CONFIG_ID";

/** BISUAT typically does not expire. Stored as ~10 years so existing expiry columns stay valid. */
export const UNIFIED_TOKEN_EXPIRES_IN_SECONDS = 315_360_000;

export function isUnifiedLoginEnabled(): boolean {
  return Boolean(process.env[META_LOGIN_CONFIG_ID_ENV]?.trim());
}

/**
 * Extra env required to start Unified Login. INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET
 * are still used, but they must be the Meta app ID and Meta app secret from
 * App Dashboard > Basic settings — not a separate Instagram App ID/Secret
 * (new Unified Login apps do not show those).
 */
export function getMissingUnifiedLoginEnv(): string[] {
  const missing: string[] = [];
  if (!process.env[META_LOGIN_CONFIG_ID_ENV]?.trim()) {
    missing.push(META_LOGIN_CONFIG_ID_ENV);
  }
  return missing;
}

export function getUnifiedGraphBase(): string {
  const version = process.env.META_GRAPH_API_VERSION ?? "v27.0";
  return `https://graph.facebook.com/${version}`;
}

export function getUnifiedAuthorizationUrl(
  redirectUri: string,
  state: string
): string {
  const params = new URLSearchParams({
    client_id: requireEnv("INSTAGRAM_APP_ID"),
    config_id: requireEnv(META_LOGIN_CONFIG_ID_ENV),
    redirect_uri: redirectUri,
    response_type: "code",
    state,
    // Always show Instagram and Facebook login options, even if a Facebook
    // session is already in the browser.
    prompt: "login",
  });
  return `https://www.facebook.com/dialog/oauth?${params.toString()}`;
}

export async function exchangeUnifiedCodeForToken(
  code: string,
  redirectUri: string
): Promise<{ accessToken: string; expiresIn: number }> {
  const url = new URL(`${getUnifiedGraphBase()}/oauth/access_token`);
  url.searchParams.set("client_id", requireEnv("INSTAGRAM_APP_ID"));
  url.searchParams.set("client_secret", requireEnv("INSTAGRAM_APP_SECRET"));
  url.searchParams.set("code", code);
  // Included so the exchange matches the redirect URI saved on the configuration.
  url.searchParams.set("redirect_uri", redirectUri);

  const response = await fetch(url.toString());
  const data = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: { message?: string; type?: string } | string;
    error_description?: string;
  };

  if (!response.ok || !data.access_token) {
    const message =
      (typeof data.error === "object" && data.error?.message) ||
      (typeof data.error === "string" && data.error) ||
      data.error_description ||
      JSON.stringify(data);
    throw new Error(`Token exchange failed: ${message}`);
  }

  return {
    accessToken: data.access_token,
    expiresIn: data.expires_in ?? UNIFIED_TOKEN_EXPIRES_IN_SECONDS,
  };
}

export type AssignedInstagramAccount = {
  id: string;
  username: string;
  name?: string;
};

export async function getAssignedInstagramAccounts(
  accessToken: string
): Promise<AssignedInstagramAccount[]> {
  const url = new URL(`${getUnifiedGraphBase()}/me/assigned_instagram_accounts`);
  url.searchParams.set("fields", "id,username,name");
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url.toString());
  const data = (await response.json()) as {
    data?: AssignedInstagramAccount[];
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(
      data.error?.message || "Failed to list assigned Instagram accounts"
    );
  }
  return data.data ?? [];
}

/**
 * Pick the Instagram professional account this instance is allowed to store.
 * Always refuses @grxnteverett. In single-tenant mode, requires
 * OPEN_REPLY_ALLOWED_IG_USERNAME and returns only that account.
 */
export function selectAssignedAccount(
  accounts: AssignedInstagramAccount[]
): AssignedInstagramAccount {
  if (accounts.length === 0) {
    throw new StudioApiError(
      400,
      "No Instagram professional account was shared during login. Choose a business portfolio and an Instagram account, then try again."
    );
  }

  const usable = accounts.filter((account) => !isForbiddenUsername(account.username));
  if (usable.length === 0) {
    assertAllowedInstagramUsername(accounts[0].username);
    // Unreachable: assert throws for a forbidden username.
    throw new StudioApiError(403, "No allowed Instagram account was shared.");
  }

  const tenant = getTenantConfig();
  if (tenant.enabled) {
    if (!tenant.allowedIgUsername) {
      throw new StudioApiError(
        503,
        "Single-tenant mode is on (OPEN_REPLY_TENANT) but OPEN_REPLY_ALLOWED_IG_USERNAME is not set."
      );
    }
    const match = usable.find(
      (account) =>
        account.username.replace(/^@/, "").toLowerCase() === tenant.allowedIgUsername
    );
    if (!match) {
      throw new StudioApiError(
        403,
        `This Open Reply instance is locked to @${tenant.allowedIgUsername}. The account(s) shared during login cannot be used here.`
      );
    }
    assertAllowedInstagramUsername(match.username);
    return match;
  }

  assertAllowedInstagramUsername(usable[0].username);
  return usable[0];
}

export async function getUnifiedUserInfo(
  accessToken: string
): Promise<{
  id: string;
  user_id: string;
  username: string;
  name?: string;
  profile_picture_url?: string;
  followers_count?: number;
}> {
  const selected = selectAssignedAccount(
    await getAssignedInstagramAccounts(accessToken)
  );

  const url = new URL(`${getUnifiedGraphBase()}/${selected.id}`);
  url.searchParams.set(
    "fields",
    "id,username,name,profile_picture_url,followers_count"
  );
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url.toString());
  const details = (await response.json()) as {
    id?: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
    followers_count?: number;
    error?: { message?: string };
  };
  if (!response.ok) {
    // Fall back to the assignment payload if the detail call is denied.
    return {
      id: selected.id,
      user_id: selected.id,
      username: selected.username,
      name: selected.name,
    };
  }

  return {
    id: details.id ?? selected.id,
    user_id: selected.id,
    username: details.username ?? selected.username,
    name: details.name ?? selected.name,
    profile_picture_url: details.profile_picture_url,
    followers_count: details.followers_count,
  };
}

/** Resolve the Instagram professional account ID for /me replacements. */
export async function resolveUnifiedInstagramUserId(
  accessToken: string
): Promise<string> {
  const selected = selectAssignedAccount(
    await getAssignedInstagramAccounts(accessToken)
  );
  return selected.id;
}

export async function subscribeUnifiedAccountToWebhooks(
  instagramAccountId: string,
  accessToken: string
): Promise<{ success: boolean }> {
  const url = new URL(
    `${getUnifiedGraphBase()}/${instagramAccountId}/subscribed_apps`
  );
  url.searchParams.set("subscribed_fields", "comments,messages");
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url.toString(), { method: "POST" });
  const data = (await response.json()) as {
    success?: boolean;
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(data.error?.message || "Webhook subscription failed");
  }
  return { success: data.success !== false };
}

/** Keep getMetaGraphApiVersion() available for call sites that still need the default. */
export function unifiedOrLegacyGraphVersion(): string {
  if (isUnifiedLoginEnabled()) {
    return process.env.META_GRAPH_API_VERSION ?? "v27.0";
  }
  return getMetaGraphApiVersion();
}
