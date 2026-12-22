import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hashOtp } from './otp-hash';
import { OtpService } from './otp.service';
import type { EmailOtpChannel } from './channels/email.channel';
import type { TwilioWhatsAppOtpChannel } from './channels/twilio-whatsapp.channel';
import type { Env } from '../../config/env.schema';
import type { PrismaService } from '../../prisma/prisma.service';

describe('hashOtp', () => {
  it('hashes consistently', () => {
    expect(hashOtp('123456')).toBe(hashOtp('123456'));
  });

  it('differs for different codes', () => {
    expect(hashOtp('123456')).not.toBe(hashOtp('654321'));
  });
});

describe('OtpService email change', () => {
  const prisma = {
    otpChallenge: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const config = {
    get: jest.fn((key: string) => {
      if (key === 'OTP_CHANNELS') return 'email';
      if (key === 'OTP_TTL_SECONDS') return 300;
      return undefined;
    }),
  };

  const email = {
    id: 'email' as const,
    send: jest.fn(),
  };

  const whatsapp = {
    id: 'whatsapp' as const,
    send: jest.fn(),
  };

  let service: OtpService;

  const baseChallenge = {
    id: 'challenge-1',
    destination: 'new@example.com',
    channel: 'email',
    purpose: 'email_change',
    codeHash: hashOtp('123456'),
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null as Date | null,
    attempts: 0,
    createdAt: new Date(),
    userId: 'user-1',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OtpService(
      prisma as unknown as PrismaService,
      config as unknown as ConfigService<Env, true>,
      email as unknown as EmailOtpChannel,
      whatsapp as unknown as TwilioWhatsAppOtpChannel,
    );
    prisma.otpChallenge.create.mockResolvedValue({ id: 'challenge-1' });
    prisma.otpChallenge.update.mockResolvedValue({});
    email.send.mockResolvedValue(undefined);
  });

  it('creates an email-change challenge bound to the authenticated user', async () => {
    const result = await service.requestEmailChangeOtp(
      'user-1',
      ' New@Example.com ',
    );

    expect(result).toEqual(
      expect.objectContaining({
        challengeId: 'challenge-1',
        channel: 'email',
        purpose: 'email_change',
      }),
    );
    expect(prisma.otpChallenge.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        destination: 'new@example.com',
        channel: 'email',
        purpose: 'email_change',
        userId: 'user-1',
      }),
    });
    expect(email.send).toHaveBeenCalledWith(
      'new@example.com',
      expect.stringMatching(/^\d{6}$/),
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('returns the destination after successful email-change verification without consuming the challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...baseChallenge });

    await expect(
      service.verifyEmailChangeChallenge('user-1', 'challenge-1', '123456'),
    ).resolves.toEqual({ destination: 'new@example.com' });

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a wrong email-change code and increments attempts without consuming the challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...baseChallenge });

    await expect(
      service.verifyEmailChangeChallenge('user-1', 'challenge-1', '000000'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).toHaveBeenCalledWith({
      where: { id: 'challenge-1' },
      data: {
        attempts: { increment: 1 },
      },
    });
    expect(prisma.otpChallenge.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          consumedAt: expect.any(Date),
        }),
      }),
    );
  });

  it('rejects an expired email-change challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...baseChallenge,
      expiresAt: new Date(Date.now() - 1000),
    });

    await expect(
      service.verifyEmailChangeChallenge('user-1', 'challenge-1', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects an already consumed email-change challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...baseChallenge,
      consumedAt: new Date(),
    });

    await expect(
      service.verifyEmailChangeChallenge('user-1', 'challenge-1', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects an email-change challenge belonging to another user', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...baseChallenge });

    await expect(
      service.verifyEmailChangeChallenge('user-2', 'challenge-1', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects an email-change challenge after maximum attempts', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...baseChallenge,
      attempts: 5,
    });

    await expect(
      service.verifyEmailChangeChallenge('user-1', 'challenge-1', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('does not allow the public OTP request flow to start email change', async () => {
    await expect(
      service.requestOtp('email', 'new@example.com', 'email_change'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.otpChallenge.create).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('does not allow the public OTP verify flow to complete email change', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...baseChallenge });

    await expect(
      service.verifyOtpChallenge('challenge-1', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
