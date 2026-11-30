import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { ensureWorkspaceForUser } from "@/lib/workspace";

export const PASSWORD_PROVIDER_ID = "credentials";

const LOGIN_WINDOW_SECONDS = 15 * 60;
const MAX_ATTEMPTS_PER_EMAIL = 5;
const MAX_ATTEMPTS_PER_IP = 20;

/**
 * Valid bcrypt hash of a throwaway string. A failed email still spends a
 * bcrypt compare so the allowed address is not leaked by response timing.
 */
export const DUMMY_PASSWORD_HASH =
  "$2a$12$V4KE8lLYGAZVsMT.vkAK8.wc7sxGDLoHhyQ.W83GOmNcliU0RPpU2";

type AttemptState = { count: number; resetAt: number };

const memoryAttempts = new Map<string, AttemptState>();

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getAllowedLoginEmail(): string | null {
  const value = process.env.LOGIN_ALLOWED_EMAIL?.trim().toLowerCase();
  return value ? value : null;
}

export function getLoginPasswordHash(): string | null {
  const value = process.env.LOGIN_PASSWORD_HASH?.trim();
  return value ? value : null;
}

/** Show the password form and register the Credentials provider. */
export function isPasswordLoginEnabled(): boolean {
  return getAllowedLoginEmail() !== null;
}

/** True once Grant has set the bcrypt hash, so a sign-in can succeed. */
export function isPasswordLoginConfigured(): boolean {
  return getAllowedLoginEmail() !== null && getLoginPasswordHash() !== null;
}

export function isMagicLinkConfigured(): boolean {
  return Boolean(process.env.EMAIL_SERVER || process.env.RESEND_API_KEY);
}

export function safeEqualString(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  const len = Math.max(aBuf.length, bBuf.length, 1);
  const aPad = Buffer.alloc(len);
  const bPad = Buffer.alloc(len);
  aBuf.copy(aPad);
  bBuf.copy(bPad);
  const lengthMatch = aBuf.length === bBuf.length;
  const contentMatch = timingSafeEqual(aPad, bPad);
  return lengthMatch && contentMatch;
}

export function resetPasswordLoginAttemptsForTests(): void {
  memoryAttempts.clear();
}

function memoryPeek(key: string, max: number): boolean {
  const now = Date.now();
  const current = memoryAttempts.get(key);
  if (!current || current.resetAt <= now) return false;
  return current.count >= max;
}

function memoryRecord(key: string): void {
  const now = Date.now();
  const current = memoryAttempts.get(key);
  if (!current || current.resetAt <= now) {
    memoryAttempts.set(key, {
      count: 1,
      resetAt: now + LOGIN_WINDOW_SECONDS * 1000,
    });
    return;
  }
  current.count += 1;
}

function memoryClear(key: string): void {
  memoryAttempts.delete(key);
}

async function redisClient(): Promise<import("ioredis").default | null> {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  try {
    const Redis = (await import("ioredis")).default;
    return new Redis(url, {
      maxRetriesPerRequest: 1,
      connectTimeout: 1500,
      lazyConnect: true,
    });
  } catch {
    return null;
  }
}

async function withRedis<T>(
  fn: (client: import("ioredis").default) => Promise<T>
): Promise<T | null> {
  const client = await redisClient();
  if (!client) return null;
  try {
    if (client.status === "wait") {
      await client.connect();
    }
    return await fn(client);
  } catch {
    return null;
  } finally {
    try {
      client.disconnect();
    } catch {
      // ignore
    }
  }
}

export async function isLoginRateLimited(
  email: string,
  ip?: string | null
): Promise<boolean> {
  const emailKey = `login:email:${normalizeEmail(email)}`;
  const ipKey = ip ? `login:ip:${ip}` : null;

  const fromRedis = await withRedis(async (client) => {
    const emailCount = Number((await client.get(emailKey)) ?? "0");
    if (emailCount >= MAX_ATTEMPTS_PER_EMAIL) return true;
    if (ipKey) {
      const ipCount = Number((await client.get(ipKey)) ?? "0");
      if (ipCount >= MAX_ATTEMPTS_PER_IP) return true;
    }
    return false;
  });
  if (fromRedis !== null) return fromRedis;

  if (memoryPeek(emailKey, MAX_ATTEMPTS_PER_EMAIL)) return true;
  if (ipKey && memoryPeek(ipKey, MAX_ATTEMPTS_PER_IP)) return true;
  return false;
}

export async function recordLoginFailure(
  email: string,
  ip?: string | null
): Promise<void> {
  const emailKey = `login:email:${normalizeEmail(email)}`;
  const ipKey = ip ? `login:ip:${ip}` : null;

  const ok = await withRedis(async (client) => {
    const emailCount = await client.incr(emailKey);
    if (emailCount === 1) {
      await client.expire(emailKey, LOGIN_WINDOW_SECONDS);
    }
    if (ipKey) {
      const ipCount = await client.incr(ipKey);
      if (ipCount === 1) {
        await client.expire(ipKey, LOGIN_WINDOW_SECONDS);
      }
    }
    return true;
  });
  if (ok) return;

  memoryRecord(emailKey);
  if (ipKey) memoryRecord(ipKey);
}

export async function clearLoginFailures(
  email: string,
  ip?: string | null
): Promise<void> {
  const emailKey = `login:email:${normalizeEmail(email)}`;
  const ipKey = ip ? `login:ip:${ip}` : null;

  const ok = await withRedis(async (client) => {
    await client.del(emailKey);
    if (ipKey) await client.del(ipKey);
    return true;
  });
  if (ok) return;

  memoryClear(emailKey);
  if (ipKey) memoryClear(ipKey);
}

export function clientIpFromRequest(request?: Request | null): string | null {
  if (!request) return null;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || null;
}

export async function passwordsMatch(
  password: string,
  hash: string
): Promise<boolean> {
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

export async function verifyPasswordCredentials(
  email: string,
  password: string
): Promise<boolean> {
  const allowed = getAllowedLoginEmail();
  const hash = getLoginPasswordHash();
  const normalized = normalizeEmail(email);
  const emailMatches = allowed ? safeEqualString(normalized, allowed) : false;
  const hashToCheck = emailMatches && hash ? hash : DUMMY_PASSWORD_HASH;
  const passwordMatches = await passwordsMatch(password, hashToCheck);
  return Boolean(emailMatches && hash && passwordMatches);
}

export async function findOrCreatePasswordUser(email: string): Promise<{
  id: string;
  email: string;
  name?: string | null;
}> {
  const normalized = normalizeEmail(email);
  let user = await prisma.user.findUnique({
    where: { email: normalized },
  });

  if (!user) {
    user = await prisma.user.create({
      data: {
        email: normalized,
        emailVerified: new Date(),
      },
    });
  }

  await ensureWorkspaceForUser(user.id, user.email);
  return { id: user.id, email: user.email ?? normalized, name: user.name };
}

export async function authorizePasswordLogin(
  credentials: Partial<Record<"email" | "password", unknown>> | undefined,
  request?: Request | null
): Promise<{ id: string; email: string; name?: string | null } | null> {
  const email = typeof credentials?.email === "string" ? credentials.email : "";
  const password =
    typeof credentials?.password === "string" ? credentials.password : "";
  const ip = clientIpFromRequest(request);

  if (!email || !password) {
    return null;
  }

  if (await isLoginRateLimited(email, ip)) {
    return null;
  }

  const valid = await verifyPasswordCredentials(email, password);
  if (!valid) {
    await recordLoginFailure(email, ip);
    return null;
  }

  await clearLoginFailures(email, ip);
  return findOrCreatePasswordUser(email);
}

export function getPasswordLoginProvider() {
  if (!isPasswordLoginEnabled()) return null;

  return Credentials({
    id: PASSWORD_PROVIDER_ID,
    name: "Email and password",
    credentials: {
      email: { label: "Email", type: "email" },
      password: { label: "Password", type: "password" },
    },
    async authorize(credentials, request) {
      return authorizePasswordLogin(credentials, request);
    },
  });
}
