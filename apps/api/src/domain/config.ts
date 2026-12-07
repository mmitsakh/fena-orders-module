export interface DomainConfig {
  orderExpiryMinutes: number;
  authTokenSecret: string;
  emailMaxAttempts: number;
  emailBackoffMs: number;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): DomainConfig {
  return {
    orderExpiryMinutes: Number(env.ORDER_EXPIRY_MINUTES ?? 10),
    authTokenSecret: env.AUTH_TOKEN_SECRET ?? 'change-me-local-dev-only',
    emailMaxAttempts: 3,
    emailBackoffMs: Number(env.EMAIL_BACKOFF_MS ?? 30_000),
  };
}
