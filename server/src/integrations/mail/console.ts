import type { Mailer } from './index.js';

export type OutboxMail = { to: string; subject: string; text: string; html?: string; at: string };

/** Development driver: prints the mail and keeps it in memory (exposed via GET /dev/outbox in non-production). */
export class ConsoleMailer implements Mailer {
  readonly outbox: OutboxMail[] = [];
  constructor(private readonly quiet = false) {}
  async send(m: { to: string; subject: string; text: string; html?: string }) {
    this.outbox.push({ ...m, at: new Date().toISOString() });
    if (this.outbox.length > 200) this.outbox.shift();
    if (!this.quiet) console.log(`[mail] to=${m.to} subject=${m.subject}\n${m.text}`);
    return { providerMsgId: `console-${this.outbox.length}` };
  }
}
