import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  META_LOGIN_CONFIG_ID_ENV,
  UNIFIED_TOKEN_EXPIRES_IN_SECONDS,
  exchangeUnifiedCodeForToken,
  getMissingUnifiedLoginEnv,
  getUnifiedAuthorizationUrl,
  isUnifiedLoginEnabled,
  selectAssignedAccount,
} from "../incension/meta/unified-login";
import { StudioApiError } from "../incension/studio-api/errors";
import { exchangeCodeForToken, getAuthorizationUrl } from "../lib/meta/oauth";
import {
  getLongLivedToken,
  getUserInfo,
  refreshLongLivedToken,
} from "../lib/meta/client";

const SECRET = "test-secret-with-enough-length";
const ENC = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("NEXTAUTH_SECRET", SECRET);
  vi.stubEnv("ENCRYPTION_KEY", ENC);
  vi.stubEnv("INSTAGRAM_APP_ID", "1617521902979641");
  vi.stubEnv("INSTAGRAM_APP_SECRET", "meta-app-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Unified Login feature flag", () => {
  it("is off when META_LOGIN_CONFIG_ID is unset, so Instagram Login stays the default", () => {
    expect(isUnifiedLoginEnabled()).toBe(false);
    expect(getMissingUnifiedLoginEnv()).toEqual([META_LOGIN_CONFIG_ID_ENV]);
    const url = getAuthorizationUrl(
      "https://openreply-amanda.vercel.app/api/instagram/callback",
      "state.token"
    );
    expect(url.startsWith("https://api.instagram.com/oauth/authorize?")).toBe(
      true
    );
    expect(url).toContain("instagram_business_basic");
    expect(url).not.toContain("config_id");
  });

  it("builds a facebook.com dialog URL with config_id and no instagram_business scopes", () => {
    vi.stubEnv(META_LOGIN_CONFIG_ID_ENV, "1234567890");
    expect(isUnifiedLoginEnabled()).toBe(true);
    expect(getMissingUnifiedLoginEnv()).toEqual([]);

    const redirect = "https://openreply-amanda.vercel.app/api/instagram/callback";
    const url = new URL(getUnifiedAuthorizationUrl(redirect, "state.token"));
    expect(url.origin + url.pathname).toBe(
      "https://www.facebook.com/dialog/oauth"
    );
    expect(url.searchParams.get("client_id")).toBe("1617521902979641");
    expect(url.searchParams.get("config_id")).toBe("1234567890");
    expect(url.searchParams.get("redirect_uri")).toBe(redirect);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("state.token");
    expect(url.searchParams.get("prompt")).toBe("login");
    expect(url.searchParams.get("scope")).toBeNull();

    const hooked = getAuthorizationUrl(redirect, "state.token");
    expect(hooked).toBe(url.toString());
  });
});

describe("Unified Login token exchange and user info", () => {
  it("exchanges the code at graph.facebook.com with the Meta app secret", async () => {
    vi.stubEnv(META_LOGIN_CONFIG_ID_ENV, "1234567890");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: "bisuat-token" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await exchangeUnifiedCodeForToken(
      "auth-code",
      "https://openreply-amanda.vercel.app/api/instagram/callback"
    );
    expect(result.accessToken).toBe("bisuat-token");
    expect(result.expiresIn).toBe(UNIFIED_TOKEN_EXPIRES_IN_SECONDS);

    const called = new URL(fetchMock.mock.calls[0][0] as string);
    expect(called.host).toBe("graph.facebook.com");
    expect(called.pathname).toBe("/v27.0/oauth/access_token");
    expect(called.searchParams.get("client_id")).toBe("1617521902979641");
    expect(called.searchParams.get("client_secret")).toBe("meta-app-secret");
    expect(called.searchParams.get("code")).toBe("auth-code");

    const hooked = await exchangeCodeForToken(
      "auth-code",
      "https://openreply-amanda.vercel.app/api/instagram/callback"
    );
    expect(hooked).toEqual({ accessToken: "bisuat-token", userId: "" });

    const longLived = await getLongLivedToken("bisuat-token");
    expect(longLived).toEqual({
      accessToken: "bisuat-token",
      expiresIn: UNIFIED_TOKEN_EXPIRES_IN_SECONDS,
    });
    const refreshed = await refreshLongLivedToken("bisuat-token");
    expect(refreshed.accessToken).toBe("bisuat-token");
  });

  it("resolves the professional account from assigned_instagram_accounts, not /me", async () => {
    vi.stubEnv(META_LOGIN_CONFIG_ID_ENV, "1234567890");
    vi.stubEnv("OPEN_REPLY_TENANT", "amanda-banks");
    vi.stubEnv("OPEN_REPLY_ALLOWED_IG_USERNAME", "amanda.banks");

    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/assigned_instagram_accounts")) {
        return {
          ok: true,
          json: async () => ({
            data: [
              { id: "ig-1", username: "amanda.banks", name: "Amanda Banks" },
            ],
          }),
        };
      }
      if (url.pathname.endsWith("/ig-1")) {
        return {
          ok: true,
          json: async () => ({
            id: "ig-1",
            username: "amanda.banks",
            name: "Amanda Banks",
            followers_count: 100,
          }),
        };
      }
      throw new Error(`unexpected fetch ${url.toString()}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const info = await getUserInfo("bisuat-token");
    expect(info).toMatchObject({
      id: "ig-1",
      user_id: "ig-1",
      username: "amanda.banks",
    });
    const paths = fetchMock.mock.calls.map(
      (call) => new URL(call[0] as string).pathname
    );
    expect(paths.some((path) => path.endsWith("/me"))).toBe(false);
    expect(
      paths.some((path) => path.endsWith("/assigned_instagram_accounts"))
    ).toBe(true);
  });
});

describe("selectAssignedAccount tenant lock", () => {
  it("refuses @grxnteverett even if it is the only account shared", () => {
    expect(() =>
      selectAssignedAccount([{ id: "1", username: "grxnteverett" }])
    ).toThrow(StudioApiError);
    try {
      selectAssignedAccount([{ id: "1", username: "@GrxntEverett" }]);
    } catch (error) {
      expect((error as StudioApiError).status).toBe(403);
      expect((error as StudioApiError).message).toMatch(/grxnteverett/i);
    }
  });

  it("requires OPEN_REPLY_ALLOWED_IG_USERNAME when tenant mode is on", () => {
    vi.stubEnv("OPEN_REPLY_TENANT", "amanda-banks");
    expect(() =>
      selectAssignedAccount([{ id: "1", username: "amanda.banks" }])
    ).toThrow(/OPEN_REPLY_ALLOWED_IG_USERNAME/);
  });

  it("picks the allowed account and ignores another shared account", () => {
    vi.stubEnv("OPEN_REPLY_TENANT", "amanda-banks");
    vi.stubEnv("OPEN_REPLY_ALLOWED_IG_USERNAME", "amanda.banks");
    const selected = selectAssignedAccount([
      { id: "other", username: "some.other" },
      { id: "ig-1", username: "Amanda.Banks" },
    ]);
    expect(selected).toEqual({ id: "ig-1", username: "Amanda.Banks" });
  });
});
