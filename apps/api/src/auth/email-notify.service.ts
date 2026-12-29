import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import type { Env } from '../config/env.schema';

@Injectable()
export class EmailNotifyService {
  private readonly logger = new Logger(EmailNotifyService.name);
  private readonly resend: Resend | null;
  private readonly nodeEnv: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    const apiKey = this.config.get('RESEND_API_KEY', { infer: true });
    this.resend = apiKey ? new Resend(apiKey) : null;
    this.nodeEnv = this.config.get('NODE_ENV', { infer: true });
  }

  async sendPhoneChangedNotice(
    destination: string,
    newPhone: string,
  ): Promise<void> {
    const from =
      this.config.get('EMAIL_FROM', { infer: true }) ?? 'onboarding@resend.dev';
    const subject = 'Your phone number was changed';
    const text = `The phone number on your account was changed to ${newPhone}. If you did not make this change, sign in and review your account security.`;

    if (!this.resend) {
      this.logger.warn(
        `Resend not configured — phone change notice for ${destination}: ${newPhone}`,
      );
      return;
    }

    const { error } = await this.resend.emails.send({
      from,
      to: destination,
      subject,
      text,
    });

    if (error) {
      if (this.nodeEnv === 'development') {
        this.logger.warn(
          `Resend send failed (${error.message}) — phone change notice for ${destination}`,
        );
        return;
      }
      this.logger.error(
        `Failed to send phone change notice to ${destination}: ${error.message}`,
      );
    }
  }
}
