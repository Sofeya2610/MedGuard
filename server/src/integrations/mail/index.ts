import type { Config } from '../../config.js';
import { ConsoleMailer } from './console.js';
import { SmtpMailer } from './smtp.js';

export interface Mailer {
  send(m: { to: string; subject: string; text: string; html?: string }): Promise<{ providerMsgId?: string }>;
}

export function createMailer(cfg: Config): Mailer {
  return cfg.mailDriver === 'smtp' ? new SmtpMailer(cfg) : new ConsoleMailer();
}
export { ConsoleMailer, SmtpMailer };
