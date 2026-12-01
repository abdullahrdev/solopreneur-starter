import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import twilio from 'twilio';
import type { Env } from '../../../config/env.schema';
import type { OtpChannel } from '../otp.types';

@Injectable()
export class TwilioWhatsAppOtpChannel implements OtpChannel {
  readonly id = 'whatsapp' as const;
  private readonly logger = new Logger(TwilioWhatsAppOtpChannel.name);
  private readonly client: ReturnType<typeof twilio> | null;

  constructor(private readonly config: ConfigService<Env, true>) {
    const sid = this.config.get('TWILIO_ACCOUNT_SID', { infer: true });
    const token = this.config.get('TWILIO_AUTH_TOKEN', { infer: true });
    this.client = sid && token ? twilio(sid, token) : null;
  }

  async send(destination: string, code: string): Promise<void> {
    const from = this.config.get('TWILIO_WHATSAPP_FROM', { infer: true });
    if (!this.client || !from) {
      this.logger.warn(
        `Twilio WhatsApp not configured — OTP for ${destination}: ${code}`,
      );
      return;
    }

    const to = destination.startsWith('whatsapp:')
      ? destination
      : `whatsapp:${destination}`;

    await this.client.messages.create({
      from,
      to,
      body: `Your login code is ${code}. It expires shortly.`,
    });
  }
}
