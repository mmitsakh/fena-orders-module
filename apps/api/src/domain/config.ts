export interface DomainConfig {
  orderExpiryMinutes: number;
  authTokenSecret: string;
  emailMaxAttempts: number;
  emailBackoffMs: number;
  smtpHost: string;
  smtpPort: number;
  mailFrom: string;
  emailFailureMode: 'none' | 'always' | 'first_n';
  emailFailCount: number;
  paymentLatencyMs: number;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): DomainConfig {
  return {
    orderExpiryMinutes: Number(env.ORDER_EXPIRY_MINUTES ?? 10),
    authTokenSecret: env.AUTH_TOKEN_SECRET ?? 'change-me-local-dev-only',
    emailMaxAttempts: 3,
    emailBackoffMs: Number(env.EMAIL_BACKOFF_MS ?? 30_000),
    smtpHost: env.SMTP_HOST ?? 'localhost',
    smtpPort: Number(env.SMTP_PORT ?? 1025),
    mailFrom: env.MAIL_FROM ?? 'Fena Shop <orders@example.com>',
    emailFailureMode: (env.EMAIL_FAILURE_MODE as DomainConfig['emailFailureMode']) ?? 'none',
    emailFailCount: Number(env.EMAIL_FAIL_COUNT ?? 2),
    paymentLatencyMs: Number(env.PAYMENT_LATENCY_MS ?? 300),
  };
}
