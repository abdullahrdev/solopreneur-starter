import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import type { Env } from '../../../config/env.schema';
import type { OtpChannel } from '../otp.types';

@Injectable()
export class EmailOtpChannel implements OtpChannel {
  readonly id = 'email' as const;
  private readonly logger = new Logger(EmailOtpChannel.name);
  private readonly resend: Resend | null;
  private readonly nodeEnv: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    const apiKey = this.config.get('RESEND_API_KEY', { infer: true });
    this.resend = apiKey ? new Resend(apiKey) : null;
    this.nodeEnv = this.config.get('NODE_ENV', { infer: true });
  }

  async send(destination: string, code: string): Promise<void> {
    const from =
      this.config.get('EMAIL_FROM', { infer: true }) ?? 'onboarding@resend.dev';

    if (!this.resend) {
      this.logger.warn(
        `Resend not configured — OTP for ${destination}: ${code}`,
      );
      return;
    }

    const { error } = await this.resend.emails.send({
      from,
      to: destination,
      subject: 'Your login code',
      text: `Your one-time code is ${code}. It expires shortly.`,
    });

    if (error) {
      if (this.nodeEnv === 'development') {
        this.logger.warn(
          `Resend send failed (${error.message}) — OTP for ${destination}: ${code}`,
        );
        return;
      }
      throw new BadGatewayException(
        `Failed to send OTP email: ${error.message}`,
      );
    }
  }
}
