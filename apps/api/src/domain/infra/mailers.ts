import nodemailer from 'nodemailer';
import type { EmailMessage, Mailer } from '../ports';

/** Sends through SMTP (Mailpit locally, a transactional email service in production). */
export class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(
    private readonly from: string,
    opts: { host: string; port: number },
  ) {
    this.transport = nodemailer.createTransport({ host: opts.host, port: opts.port, secure: false });
  }
  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}

export type FailureMode = 'none' | 'always' | 'first_n';

/**
 * Failure injection for demos and tests: wraps a mailer and fails on purpose.
 * first_n fails the first `count` attempts of each message (keyed by subject + recipient),
 * so a confirmation email succeeds on a later retry.
 */
export class FailureInjectingMailer implements Mailer {
  private readonly attempts = new Map<string, number>();
  constructor(
    private readonly inner: Mailer,
    private readonly mode: FailureMode,
    private readonly count = 2,
  ) {}
  async send(message: EmailMessage): Promise<void> {
    const key = `${message.to}|${message.subject}`;
    const n = (this.attempts.get(key) ?? 0) + 1;
    this.attempts.set(key, n);
    if (this.mode === 'always' || (this.mode === 'first_n' && n <= this.count)) {
      throw new Error(`Simulated SMTP failure (attempt ${n})`);
    }
    await this.inner.send(message);
  }
}

/** Keeps messages in memory (tests). */
export class RecordingMailer implements Mailer {
  readonly sent: EmailMessage[] = [];
  failuresLeft = 0;
  async send(message: EmailMessage): Promise<void> {
    if (this.failuresLeft > 0) {
      this.failuresLeft--;
      throw new Error('Simulated SMTP failure');
    }
    this.sent.push(message);
  }
}
