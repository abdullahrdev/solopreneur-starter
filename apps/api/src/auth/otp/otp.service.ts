import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'node:crypto';
import type {
  AuthTokenResponse,
  OtpChannelId,
  OtpRequestResponse,
} from '@starter/shared';
import type { Env } from '../../config/env.schema';
import { enabledOtpChannels } from '../../config/features';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtService } from '../jwt.service';
import { EmailOtpChannel } from './channels/email.channel';
import { TwilioWhatsAppOtpChannel } from './channels/twilio-whatsapp.channel';
import { hashOtp } from './otp-hash';
import type { OtpChannel } from './otp.types';

const MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 5;

@Injectable()
export class OtpService {
  private readonly channels = new Map<OtpChannelId, OtpChannel>();
  private readonly rateLimit = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly jwt: JwtService,
    email: EmailOtpChannel,
    whatsapp: TwilioWhatsAppOtpChannel,
  ) {
    const enabled = enabledOtpChannels(
      this.config.get('OTP_CHANNELS', { infer: true }),
    );
    for (const channel of [email, whatsapp]) {
      if (enabled.includes(channel.id)) {
        this.channels.set(channel.id, channel);
      }
    }
  }

  listChannels(): OtpChannelId[] {
    return [...this.channels.keys()];
  }

  async requestOtp(
    channel: OtpChannelId,
    destination: string,
  ): Promise<OtpRequestResponse> {
    const normalized = this.normalizeDestination(channel, destination);
    const sender = this.channels.get(channel);
    if (!sender) {
      throw new BadRequestException(`OTP channel not enabled: ${channel}`);
    }

    this.assertRateLimit(`${channel}:${normalized}`);

    const code = String(randomInt(100000, 999999));
    const ttl = this.config.get('OTP_TTL_SECONDS', { infer: true });
    const expiresAt = new Date(Date.now() + ttl * 1000);

    const challenge = await this.prisma.otpChallenge.create({
      data: {
        destination: normalized,
        channel,
        codeHash: hashOtp(code),
        expiresAt,
      },
    });

    await sender.send(normalized, code);

    return {
      challengeId: challenge.id,
      channel,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async verifyOtp(
    challengeId: string,
    code: string,
  ): Promise<AuthTokenResponse> {
    const challenge = await this.prisma.otpChallenge.findUnique({
      where: { id: challengeId },
    });

    if (!challenge || challenge.consumedAt) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Code expired');
    }
    if (challenge.attempts >= MAX_ATTEMPTS) {
      throw new UnauthorizedException('Too many attempts');
    }

    const valid = challenge.codeHash === hashOtp(code);
    await this.prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: {
        attempts: { increment: 1 },
        consumedAt: valid ? new Date() : undefined,
      },
    });

    if (!valid) {
      throw new UnauthorizedException('Invalid or expired code');
    }

    const user = await this.upsertUser(
      challenge.channel as OtpChannelId,
      challenge.destination,
    );
    const accessToken = await this.jwt.sign({
      sub: user.id,
      email: user.email,
      phone: user.phone,
    });

    return {
      accessToken,
      tokenType: 'Bearer',
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        name: user.name,
      },
    };
  }

  private async upsertUser(channel: OtpChannelId, destination: string) {
    if (channel === 'email') {
      return this.prisma.user.upsert({
        where: { email: destination },
        update: {},
        create: { email: destination },
      });
    }

    return this.prisma.user.upsert({
      where: { phone: destination },
      update: {},
      create: { phone: destination },
    });
  }

  private normalizeDestination(channel: OtpChannelId, destination: string) {
    const trimmed = destination.trim();
    if (!trimmed) {
      throw new BadRequestException('destination is required');
    }
    if (channel === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        throw new BadRequestException('Invalid email');
      }
      return trimmed.toLowerCase();
    }
    const phone = trimmed.replace(/[\s-]/g, '');
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      throw new BadRequestException('Phone must be E.164 (e.g. +923001234567)');
    }
    return phone;
  }

  private assertRateLimit(key: string) {
    const now = Date.now();
    const windowStart = now - RATE_LIMIT_WINDOW_MS;
    const stamps = (this.rateLimit.get(key) ?? []).filter(
      (t) => t > windowStart,
    );
    if (stamps.length >= RATE_LIMIT_MAX) {
      throw new HttpException(
        'Too many OTP requests',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    stamps.push(now);
    this.rateLimit.set(key, stamps);
  }
}
