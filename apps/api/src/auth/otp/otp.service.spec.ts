import {
  BadRequestException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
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

  it('sets email-change expiresAt from OTP_TTL_SECONDS', async () => {
    const before = Date.now();
    const result = await service.requestEmailChangeOtp(
      'user-1',
      'new@example.com',
    );
    const after = Date.now();
    const expiresAt = new Date(result.expiresAt).getTime();

    expect(expiresAt).toBeGreaterThanOrEqual(before + 300_000);
    expect(expiresAt).toBeLessThanOrEqual(after + 300_000);
    expect(prisma.otpChallenge.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        expiresAt: expect.any(Date),
      }),
    });
    const createdExpiresAt = (
      prisma.otpChallenge.create.mock.calls[0][0] as {
        data: { expiresAt: Date };
      }
    ).data.expiresAt.getTime();
    expect(createdExpiresAt).toBeGreaterThanOrEqual(before + 300_000);
    expect(createdExpiresAt).toBeLessThanOrEqual(after + 300_000);
  });

  it('returns 429 on the 6th email-change OTP request within 60 seconds', async () => {
    for (let i = 0; i < 5; i += 1) {
      await service.requestEmailChangeOtp('user-1', 'new@example.com');
    }

    try {
      await service.requestEmailChangeOtp('user-1', 'new@example.com');
      throw new Error('expected rate limit');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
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

describe('OtpService phone change', () => {
  const prisma = {
    otpChallenge: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const config = {
    get: jest.fn((key: string) => {
      if (key === 'OTP_CHANNELS') return 'email,whatsapp';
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

  const phoneChallenge = {
    id: 'challenge-phone',
    destination: '+923001234567',
    channel: 'whatsapp',
    purpose: 'phone_change',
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
    prisma.otpChallenge.create.mockResolvedValue({ id: 'challenge-phone' });
    prisma.otpChallenge.update.mockResolvedValue({});
    prisma.otpChallenge.updateMany.mockResolvedValue({ count: 1 });
    whatsapp.send.mockResolvedValue(undefined);
    email.send.mockResolvedValue(undefined);
  });

  it('creates a phone-change challenge bound to the authenticated user', async () => {
    const result = await service.requestPhoneChangeOtp(
      'user-1',
      '+92 300 1234567',
    );

    expect(result).toEqual(
      expect.objectContaining({
        challengeId: 'challenge-phone',
        channel: 'whatsapp',
        purpose: 'phone_change',
      }),
    );
    expect(prisma.otpChallenge.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        destination: '+923001234567',
        channel: 'whatsapp',
        purpose: 'phone_change',
        userId: 'user-1',
      }),
    });
    expect(whatsapp.send).toHaveBeenCalledWith(
      '+923001234567',
      expect.stringMatching(/^\d{6}$/),
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('sets phone-change expiresAt from OTP_TTL_SECONDS', async () => {
    const before = Date.now();
    const result = await service.requestPhoneChangeOtp(
      'user-1',
      '+923001234567',
    );
    const after = Date.now();
    const expiresAt = new Date(result.expiresAt).getTime();

    expect(expiresAt).toBeGreaterThanOrEqual(before + 300_000);
    expect(expiresAt).toBeLessThanOrEqual(after + 300_000);
  });

  it('returns 429 on the 6th phone-change OTP request within 60 seconds', async () => {
    for (let i = 0; i < 5; i += 1) {
      await service.requestPhoneChangeOtp('user-1', '+923001234567');
    }

    try {
      await service.requestPhoneChangeOtp('user-1', '+923001234567');
      throw new Error('expected rate limit');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('returns the destination after successful phone-change verification without consuming the challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...phoneChallenge });

    await expect(
      service.verifyPhoneChangeChallenge('user-1', 'challenge-phone', '123456'),
    ).resolves.toEqual({ destination: '+923001234567' });

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a phone-change challenge belonging to another user', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...phoneChallenge });

    await expect(
      service.verifyPhoneChangeChallenge('user-2', 'challenge-phone', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a wrong phone-change code and increments attempts without consuming the challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...phoneChallenge });

    await expect(
      service.verifyPhoneChangeChallenge('user-1', 'challenge-phone', '000000'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).toHaveBeenCalledWith({
      where: { id: 'challenge-phone' },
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

  it('rejects an expired phone-change challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...phoneChallenge,
      expiresAt: new Date(Date.now() - 1000),
    });

    await expect(
      service.verifyPhoneChangeChallenge('user-1', 'challenge-phone', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects an already consumed phone-change challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...phoneChallenge,
      consumedAt: new Date(),
    });

    await expect(
      service.verifyPhoneChangeChallenge('user-1', 'challenge-phone', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects a phone-change challenge after maximum attempts', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...phoneChallenge,
      attempts: 5,
    });

    await expect(
      service.verifyPhoneChangeChallenge('user-1', 'challenge-phone', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('does not consume a phone-change challenge for another user', async () => {
    prisma.otpChallenge.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.consumeBoundChallenge(
        'user-2',
        'challenge-phone',
        'phone_change',
        'whatsapp',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'challenge-phone',
        userId: 'user-2',
        purpose: 'phone_change',
        channel: 'whatsapp',
        consumedAt: null,
      }),
      data: expect.objectContaining({
        consumedAt: expect.any(Date),
      }),
    });
  });

  it('does not allow the public OTP request flow to start phone change', async () => {
    await expect(
      service.requestOtp('whatsapp', '+923001234567', 'phone_change'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.otpChallenge.create).not.toHaveBeenCalled();
    expect(whatsapp.send).not.toHaveBeenCalled();
  });

  it('does not allow the public OTP request flow to start phone re-auth', async () => {
    await expect(
      service.requestOtp('email', 'a@example.com', 'phone_reauth'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.otpChallenge.create).not.toHaveBeenCalled();
  });

  it('does not allow the public OTP verify flow to complete phone change', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...phoneChallenge });

    await expect(
      service.verifyOtpChallenge('challenge-phone', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('verifies an MFA challenge without creating or looking up a user', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...phoneChallenge,
      destination: 'a@example.com',
      channel: 'email',
      purpose: 'mfa',
      userId: null,
    });

    await expect(
      service.verifyMfaChallenge('challenge-phone', '123456'),
    ).resolves.toEqual({
      destination: 'a@example.com',
      channel: 'email',
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});

describe('OtpService phone reauth', () => {
  const prisma = {
    otpChallenge: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const config = {
    get: jest.fn((key: string) => {
      if (key === 'OTP_CHANNELS') return 'email,whatsapp';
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

  const reauthChallenge = {
    id: 'challenge-reauth',
    destination: 'a@example.com',
    channel: 'email',
    purpose: 'phone_reauth',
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
    prisma.otpChallenge.create.mockResolvedValue({ id: 'challenge-reauth' });
    prisma.otpChallenge.update.mockResolvedValue({});
    prisma.otpChallenge.updateMany.mockResolvedValue({ count: 1 });
    email.send.mockResolvedValue(undefined);
  });

  it('creates a phone-reauth challenge bound to the authenticated user', async () => {
    const result = await service.requestPhoneReauthOtp(
      'user-1',
      ' A@Example.com ',
    );

    expect(result).toEqual(
      expect.objectContaining({
        challengeId: 'challenge-reauth',
        channel: 'email',
        purpose: 'phone_reauth',
      }),
    );
    expect(prisma.otpChallenge.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        destination: 'a@example.com',
        channel: 'email',
        purpose: 'phone_reauth',
        userId: 'user-1',
      }),
    });
    expect(email.send).toHaveBeenCalledWith(
      'a@example.com',
      expect.stringMatching(/^\d{6}$/),
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('sets phone-reauth expiresAt from OTP_TTL_SECONDS', async () => {
    const before = Date.now();
    const result = await service.requestPhoneReauthOtp(
      'user-1',
      'a@example.com',
    );
    const after = Date.now();
    const expiresAt = new Date(result.expiresAt).getTime();

    expect(expiresAt).toBeGreaterThanOrEqual(before + 300_000);
    expect(expiresAt).toBeLessThanOrEqual(after + 300_000);
  });

  it('returns 429 on the 6th phone-reauth OTP request within 60 seconds', async () => {
    for (let i = 0; i < 5; i += 1) {
      await service.requestPhoneReauthOtp('user-1', 'a@example.com');
    }

    try {
      await service.requestPhoneReauthOtp('user-1', 'a@example.com');
      throw new Error('expected rate limit');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('returns the destination after successful phone-reauth verification without consuming the challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...reauthChallenge });

    await expect(
      service.verifyPhoneReauthChallenge(
        'user-1',
        'challenge-reauth',
        '123456',
      ),
    ).resolves.toEqual({ destination: 'a@example.com' });

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a wrong phone-reauth code and increments attempts without consuming the challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...reauthChallenge });

    await expect(
      service.verifyPhoneReauthChallenge(
        'user-1',
        'challenge-reauth',
        '000000',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).toHaveBeenCalledWith({
      where: { id: 'challenge-reauth' },
      data: {
        attempts: { increment: 1 },
      },
    });
  });

  it('rejects an expired phone-reauth challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...reauthChallenge,
      expiresAt: new Date(Date.now() - 1000),
    });

    await expect(
      service.verifyPhoneReauthChallenge(
        'user-1',
        'challenge-reauth',
        '123456',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects an already consumed phone-reauth challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...reauthChallenge,
      consumedAt: new Date(),
    });

    await expect(
      service.verifyPhoneReauthChallenge(
        'user-1',
        'challenge-reauth',
        '123456',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects a phone-reauth challenge belonging to another user', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...reauthChallenge });

    await expect(
      service.verifyPhoneReauthChallenge(
        'user-2',
        'challenge-reauth',
        '123456',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects a phone-reauth challenge after maximum attempts', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      ...reauthChallenge,
      attempts: 5,
    });

    await expect(
      service.verifyPhoneReauthChallenge(
        'user-1',
        'challenge-reauth',
        '123456',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('does not consume a phone-reauth challenge for another user', async () => {
    prisma.otpChallenge.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.consumeBoundChallenge(
        'user-2',
        'challenge-reauth',
        'phone_reauth',
        'email',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'challenge-reauth',
        userId: 'user-2',
        purpose: 'phone_reauth',
        channel: 'email',
        consumedAt: null,
      }),
      data: expect.objectContaining({
        consumedAt: expect.any(Date),
      }),
    });
  });

  it('does not allow the public OTP verify flow to complete phone re-auth', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({ ...reauthChallenge });

    await expect(
      service.verifyOtpChallenge('challenge-reauth', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});

describe('OtpService mismatched contact-change purposes', () => {
  const prisma = {
    otpChallenge: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const config = {
    get: jest.fn((key: string) => {
      if (key === 'OTP_CHANNELS') return 'email,whatsapp';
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

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OtpService(
      prisma as unknown as PrismaService,
      config as unknown as ConfigService<Env, true>,
      email as unknown as EmailOtpChannel,
      whatsapp as unknown as TwilioWhatsAppOtpChannel,
    );
  });

  it('rejects email-change verification of a phone-change challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      id: 'challenge-phone',
      destination: '+923001234567',
      channel: 'whatsapp',
      purpose: 'phone_change',
      codeHash: hashOtp('123456'),
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      attempts: 0,
      createdAt: new Date(),
      userId: 'user-1',
    });

    await expect(
      service.verifyEmailChangeChallenge('user-1', 'challenge-phone', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects phone-change verification of an email-change challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      id: 'challenge-email',
      destination: 'new@example.com',
      channel: 'email',
      purpose: 'email_change',
      codeHash: hashOtp('123456'),
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      attempts: 0,
      createdAt: new Date(),
      userId: 'user-1',
    });

    await expect(
      service.verifyPhoneChangeChallenge('user-1', 'challenge-email', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects phone-change verification of a phone-reauth challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      id: 'challenge-reauth',
      destination: 'a@example.com',
      channel: 'email',
      purpose: 'phone_reauth',
      codeHash: hashOtp('123456'),
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      attempts: 0,
      createdAt: new Date(),
      userId: 'user-1',
    });

    await expect(
      service.verifyPhoneChangeChallenge(
        'user-1',
        'challenge-reauth',
        '123456',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });

  it('rejects phone-reauth verification of a phone-change challenge', async () => {
    prisma.otpChallenge.findUnique.mockResolvedValue({
      id: 'challenge-phone',
      destination: '+923001234567',
      channel: 'whatsapp',
      purpose: 'phone_change',
      codeHash: hashOtp('123456'),
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      attempts: 0,
      createdAt: new Date(),
      userId: 'user-1',
    });

    await expect(
      service.verifyPhoneReauthChallenge('user-1', 'challenge-phone', '123456'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.otpChallenge.update).not.toHaveBeenCalled();
  });
});
