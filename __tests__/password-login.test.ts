import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

const { prismaMock, ensureWorkspace } = vi.hoisted(() => ({
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
  },
  ensureWorkspace: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({ prisma: prismaMock }));
vi.mock("@/lib/workspace", () => ({
  ensureWorkspaceForUser: ensureWorkspace,
}));

import {
  DUMMY_PASSWORD_HASH,
  authorizePasswordLogin,
  isMagicLinkConfigured,
  isPasswordLoginConfigured,
  isPasswordLoginEnabled,
  normalizeEmail,
  resetPasswordLoginAttemptsForTests,
  safeEqualString,
  verifyPasswordCredentials,
} from "../incension/auth/password-login";

const ALLOWED = "amandabanks.pmu@gmail.com";
const PASSWORD = "correct-horse-battery";

async function stubConfiguredLogin(password = PASSWORD) {
  const hash = await bcrypt.hash(password, 4);
  vi.stubEnv("LOGIN_ALLOWED_EMAIL", ALLOWED);
  vi.stubEnv("LOGIN_PASSWORD_HASH", hash);
  return hash;
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("REDIS_URL", "");
  resetPasswordLoginAttemptsForTests();
  prismaMock.user.findUnique.mockReset();
  prismaMock.user.create.mockReset();
  ensureWorkspace.mockReset();
  ensureWorkspace.mockResolvedValue({ id: "ws_1" });
});

describe("password login flags", () => {
  it("is disabled when LOGIN_ALLOWED_EMAIL is unset", () => {
    expect(isPasswordLoginEnabled()).toBe(false);
    expect(isPasswordLoginConfigured()).toBe(false);
  });

  it("enables the form when only the allowed email is set", () => {
    vi.stubEnv("LOGIN_ALLOWED_EMAIL", ALLOWED);
    expect(isPasswordLoginEnabled()).toBe(true);
    expect(isPasswordLoginConfigured()).toBe(false);
  });

  it("is fully configured when the email and hash are set", async () => {
    await stubConfiguredLogin();
    expect(isPasswordLoginEnabled()).toBe(true);
    expect(isPasswordLoginConfigured()).toBe(true);
  });

  it("detects a configured magic-link transport", () => {
    expect(isMagicLinkConfigured()).toBe(false);
    vi.stubEnv("RESEND_API_KEY", "re_test");
    expect(isMagicLinkConfigured()).toBe(true);
    vi.unstubAllEnvs();
    vi.stubEnv("REDIS_URL", "");
    vi.stubEnv("EMAIL_SERVER", "smtps://user:pass@mail.example.com:465");
    expect(isMagicLinkConfigured()).toBe(true);
  });
});

describe("safeEqualString and email normalize", () => {
  it("normalizes case and whitespace", () => {
    expect(normalizeEmail("  AmandaBanks.PMU@gmail.com ")).toBe(ALLOWED);
  });

  it("compares strings in constant time", () => {
    expect(safeEqualString("abc", "abc")).toBe(true);
    expect(safeEqualString("abc", "abd")).toBe(false);
    expect(safeEqualString("abc", "ab")).toBe(false);
  });
});

describe("verifyPasswordCredentials", () => {
  it("accepts only the allowed email and the matching password", async () => {
    await stubConfiguredLogin();
    expect(await verifyPasswordCredentials(ALLOWED, PASSWORD)).toBe(true);
    expect(
      await verifyPasswordCredentials("  AmandaBanks.PMU@gmail.com ", PASSWORD)
    ).toBe(true);
    expect(await verifyPasswordCredentials(ALLOWED, "wrong-password")).toBe(
      false
    );
    expect(
      await verifyPasswordCredentials("someone.else@gmail.com", PASSWORD)
    ).toBe(false);
  });

  it("rejects everyone when the hash is missing, without throwing", async () => {
    vi.stubEnv("LOGIN_ALLOWED_EMAIL", ALLOWED);
    expect(await verifyPasswordCredentials(ALLOWED, PASSWORD)).toBe(false);
  });

  it("uses a valid dummy hash so a wrong email still spends a compare", () => {
    expect(DUMMY_PASSWORD_HASH.startsWith("$2a$")).toBe(true);
  });
});

describe("authorizePasswordLogin", () => {
  it("creates the user and workspace on first login", async () => {
    await stubConfiguredLogin();
    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({
      id: "user_1",
      email: ALLOWED,
      name: null,
    });

    const user = await authorizePasswordLogin({
      email: ALLOWED,
      password: PASSWORD,
    });

    expect(user).toEqual({ id: "user_1", email: ALLOWED, name: null });
    expect(prismaMock.user.create).toHaveBeenCalledWith({
      data: {
        email: ALLOWED,
        emailVerified: expect.any(Date),
      },
    });
    expect(ensureWorkspace).toHaveBeenCalledWith("user_1", ALLOWED);
  });

  it("reuses an existing user and still ensures a workspace", async () => {
    await stubConfiguredLogin();
    prismaMock.user.findUnique.mockResolvedValue({
      id: "user_existing",
      email: ALLOWED,
      name: "Amanda",
    });

    const user = await authorizePasswordLogin({
      email: ALLOWED,
      password: PASSWORD,
    });

    expect(user).toEqual({
      id: "user_existing",
      email: ALLOWED,
      name: "Amanda",
    });
    expect(prismaMock.user.create).not.toHaveBeenCalled();
    expect(ensureWorkspace).toHaveBeenCalledWith("user_existing", ALLOWED);
  });

  it("returns null for a bad password and does not touch the database", async () => {
    await stubConfiguredLogin();
    const user = await authorizePasswordLogin({
      email: ALLOWED,
      password: "nope",
    });
    expect(user).toBeNull();
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("rate limits repeated failures for the same email", async () => {
    await stubConfiguredLogin();
    const attempt = () =>
      authorizePasswordLogin({ email: ALLOWED, password: "nope" });

    for (let i = 0; i < 5; i += 1) {
      expect(await attempt()).toBeNull();
    }

    prismaMock.user.findUnique.mockResolvedValue({
      id: "user_1",
      email: ALLOWED,
      name: null,
    });

    // Sixth attempt is blocked even with the correct password.
    expect(
      await authorizePasswordLogin({ email: ALLOWED, password: PASSWORD })
    ).toBeNull();
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  });

  it("clears failures after a successful login", async () => {
    await stubConfiguredLogin();
    prismaMock.user.findUnique.mockResolvedValue({
      id: "user_1",
      email: ALLOWED,
      name: null,
    });

    for (let i = 0; i < 4; i += 1) {
      await authorizePasswordLogin({ email: ALLOWED, password: "nope" });
    }

    expect(
      await authorizePasswordLogin({ email: ALLOWED, password: PASSWORD })
    ).toMatchObject({ id: "user_1" });

    // A later wrong password is allowed to be checked again.
    expect(
      await authorizePasswordLogin({ email: ALLOWED, password: "nope" })
    ).toBeNull();
  });
});
