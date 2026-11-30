export class RedisNotConfiguredError extends Error {
  constructor(message = "REDIS_URL is not set") {
    super(message);
    this.name = "RedisNotConfiguredError";
  }
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim());
}

export function assertRedisConfigured(): void {
  if (!isRedisConfigured()) {
    throw new RedisNotConfiguredError();
  }
}
