import nodemailer from 'nodemailer';
import type { Config } from '../../config.js';
import type { Mailer } from './index.js';

export class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(private readonly cfg: Config) {
    this.transport = nodemailer.createTransport({
      host: cfg.smtp.host,
      port: cfg.smtp.port,
      secure: cfg.smtp.port === 465,
      auth: cfg.smtp.user ? { user: cfg.smtp.user, pass: cfg.smtp.pass } : undefined,
    });
  }
  async send(m: { to: string; subject: string; text: string; html?: string }) {
    const info = await this.transport.sendMail({ from: this.cfg.mailFrom, ...m });
    return { providerMsgId: info.messageId as string | undefined };
  }
}
