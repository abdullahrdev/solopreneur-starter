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
  OtpChannelId,
  OtpPurpose,
  OtpRequestResponse,
} from '@starter/shared';
import { OTP_PURPOSES } from '@starter/shared';
import type { Env } from '../../config/env.schema';
import { enabledOtpChannels } from '../../config/features';
import { PrismaService } from '../../prisma/prisma.service';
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
    purpose: OtpPurpose = 'signin',
  ): Promise<OtpRequestResponse> {
    if (!OTP_PURPOSES.includes(purpose)) {
      throw new BadRequestException(`Invalid OTP purpose: ${purpose}`);
    }
    if (
      purpose === 'email_change' ||
      purpose === 'phone_change' ||
      purpose === 'phone_reauth'
    ) {
      throw new BadRequestException(`Invalid OTP purpose: ${purpose}`);
    }

    const normalized = this.normalizeDestination(channel, destination);
    const sender = this.channels.get(channel);
    if (!sender) {
      throw new BadRequestException(`OTP channel not enabled: ${channel}`);
    }

    if (purpose === 'signup') {
      const existing = await this.findUser(channel, normalized);
      if (existing) {
        throw new BadRequestException(
          'Account already exists — sign in instead',
        );
      }
    }

    if (
      purpose === 'forgot_password' ||
      purpose === 'mfa' ||
      purpose === 'password_change'
    ) {
      const existing = await this.findUser(channel, normalized);
      if (!existing) {
        throw new BadRequestException('No account found for that destination');
      }
    }

    this.assertRateLimit(`${channel}:${normalized}:${purpose}`);

    const code = String(randomInt(100000, 999999));
    const ttl = this.config.get('OTP_TTL_SECONDS', { infer: true });
    const expiresAt = new Date(Date.now() + ttl * 1000);

    const challenge = await this.prisma.otpChallenge.create({
      data: {
        destination: normalized,
        channel,
        purpose,
        codeHash: hashOtp(code),
        expiresAt,
      },
    });

    await sender.send(normalized, code);

    return {
      challengeId: challenge.id,
      channel,
      purpose,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async requestEmailChangeOtp(
    userId: string,
    email: string,
  ): Promise<OtpRequestResponse> {
    if (!userId?.trim()) {
      throw new BadRequestException('userId is required');
    }

    const channel: OtpChannelId = 'email';
    const purpose: OtpPurpose = 'email_change';
    const normalized = this.normalizeDestination(channel, email);
    const sender = this.channels.get(channel);
    if (!sender) {
      throw new BadRequestException(`OTP channel not enabled: ${channel}`);
    }

    this.assertRateLimit(`${channel}:${normalized}:${purpose}`);

    const code = String(randomInt(100000, 999999));
    const ttl = this.config.get('OTP_TTL_SECONDS', { infer: true });
    const expiresAt = new Date(Date.now() + ttl * 1000);

    const challenge = await this.prisma.otpChallenge.create({
      data: {
        destination: normalized,
        channel,
        purpose,
        codeHash: hashOtp(code),
        expiresAt,
        userId,
      },
    });

    await sender.send(normalized, code);

    return {
      challengeId: challenge.id,
      channel,
      purpose,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async verifyOtpChallenge(challengeId: string, code: string) {
    const challenge = await this.prisma.otpChallenge.findUnique({
      where: { id: challengeId },
    });

    if (!challenge || challenge.consumedAt) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    if (
      challenge.purpose === 'email_change' ||
      challenge.purpose === 'phone_change' ||
      challenge.purpose === 'phone_reauth'
    ) {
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

    const purpose = (challenge.purpose || 'signin') as OtpPurpose;
    const channel = challenge.channel as OtpChannelId;
    const user = await this.upsertUser(channel, challenge.destination, purpose);

    return { user, purpose, channel, destination: challenge.destination };
  }

  async verifyEmailChangeChallenge(
    userId: string,
    challengeId: string,
    code: string,
  ): Promise<{ destination: string }> {
    const challenge = await this.prisma.otpChallenge.findUnique({
      where: { id: challengeId },
    });

    if (!challenge || challenge.consumedAt) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    if (
      challenge.purpose !== 'email_change' ||
      challenge.userId !== userId ||
      challenge.channel !== 'email'
    ) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Code expired');
    }
    if (challenge.attempts >= MAX_ATTEMPTS) {
      throw new UnauthorizedException('Too many attempts');
    }

    const valid = challenge.codeHash === hashOtp(code);
    if (!valid) {
      await this.prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: {
          attempts: { increment: 1 },
        },
      });
      throw new UnauthorizedException('Invalid or expired code');
    }

    return { destination: challenge.destination };
  }

  async requestPhoneChangeOtp(
    userId: string,
    phone: string,
  ): Promise<OtpRequestResponse> {
    return this.requestBoundOtp(userId, 'whatsapp', phone, 'phone_change');
  }

  async requestPhoneReauthOtp(
    userId: string,
    email: string,
  ): Promise<OtpRequestResponse> {
    return this.requestBoundOtp(userId, 'email', email, 'phone_reauth');
  }

  async verifyPhoneChangeChallenge(
    userId: string,
    challengeId: string,
    code: string,
  ): Promise<{ destination: string }> {
    return this.verifyBoundChallenge(
      userId,
      challengeId,
      code,
      'phone_change',
      'whatsapp',
    );
  }

  async verifyPhoneReauthChallenge(
    userId: string,
    challengeId: string,
    code: string,
  ): Promise<{ destination: string }> {
    return this.verifyBoundChallenge(
      userId,
      challengeId,
      code,
      'phone_reauth',
      'email',
    );
  }

  async consumeBoundChallenge(
    userId: string,
    challengeId: string,
    purpose: OtpPurpose,
    channel: OtpChannelId,
  ): Promise<void> {
    const consumed = await this.prisma.otpChallenge.updateMany({
      where: {
        id: challengeId,
        userId,
        purpose,
        channel,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        consumedAt: new Date(),
        attempts: { increment: 1 },
      },
    });
    if (consumed.count !== 1) {
      throw new UnauthorizedException('Invalid or expired code');
    }
  }

  async verifyMfaChallenge(
    challengeId: string,
    code: string,
  ): Promise<{ destination: string; channel: OtpChannelId }> {
    const challenge = await this.prisma.otpChallenge.findUnique({
      where: { id: challengeId },
    });

    if (!challenge || challenge.consumedAt) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    if (challenge.purpose !== 'mfa') {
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

    return {
      destination: challenge.destination,
      channel: challenge.channel as OtpChannelId,
    };
  }

  private async requestBoundOtp(
    userId: string,
    channel: OtpChannelId,
    destination: string,
    purpose: OtpPurpose,
  ): Promise<OtpRequestResponse> {
    if (!userId?.trim()) {
      throw new BadRequestException('userId is required');
    }

    const normalized = this.normalizeDestination(channel, destination);
    const sender = this.channels.get(channel);
    if (!sender) {
      throw new BadRequestException(`OTP channel not enabled: ${channel}`);
    }

    this.assertRateLimit(`${channel}:${normalized}:${purpose}`);

    const code = String(randomInt(100000, 999999));
    const ttl = this.config.get('OTP_TTL_SECONDS', { infer: true });
    const expiresAt = new Date(Date.now() + ttl * 1000);

    const challenge = await this.prisma.otpChallenge.create({
      data: {
        destination: normalized,
        channel,
        purpose,
        codeHash: hashOtp(code),
        expiresAt,
        userId,
      },
    });

    await sender.send(normalized, code);

    return {
      challengeId: challenge.id,
      channel,
      purpose,
      expiresAt: expiresAt.toISOString(),
    };
  }

  private async verifyBoundChallenge(
    userId: string,
    challengeId: string,
    code: string,
    purpose: OtpPurpose,
    channel: OtpChannelId,
  ): Promise<{ destination: string }> {
    const challenge = await this.prisma.otpChallenge.findUnique({
      where: { id: challengeId },
    });

    if (!challenge || challenge.consumedAt) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    if (
      challenge.purpose !== purpose ||
      challenge.userId !== userId ||
      challenge.channel !== channel
    ) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Code expired');
    }
    if (challenge.attempts >= MAX_ATTEMPTS) {
      throw new UnauthorizedException('Too many attempts');
    }

    const valid = challenge.codeHash === hashOtp(code);
    if (!valid) {
      await this.prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: {
          attempts: { increment: 1 },
        },
      });
      throw new UnauthorizedException('Invalid or expired code');
    }

    return { destination: challenge.destination };
  }

  private async findUser(channel: OtpChannelId, destination: string) {
    if (channel === 'email') {
      return this.prisma.user.findUnique({ where: { email: destination } });
    }
    return this.prisma.user.findUnique({ where: { phone: destination } });
  }

  private async upsertUser(
    channel: OtpChannelId,
    destination: string,
    purpose: OtpPurpose,
  ) {
    const existing = await this.findUser(channel, destination);
    if (existing) {
      return existing;
    }
    if (
      purpose === 'forgot_password' ||
      purpose === 'mfa' ||
      purpose === 'password_change'
    ) {
      throw new BadRequestException('No account found for that destination');
    }
    if (channel === 'email') {
      return this.prisma.user.create({
        data: { email: destination, role: 'USER' },
      });
    }
    return this.prisma.user.create({
      data: { phone: destination, role: 'USER' },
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
