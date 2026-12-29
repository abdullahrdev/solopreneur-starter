import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { hash } from 'bcryptjs';

jest.mock('./jwt.service', () => ({
  JwtService: class JwtService {},
}));

jest.mock('./refresh-token.service', () => ({
  RefreshTokenService: class RefreshTokenService {},
}));

jest.mock('./google-id-token.verifier', () => ({
  GoogleIdTokenVerifier: class GoogleIdTokenVerifier {},
}));

import { AuthService } from './auth.service';
import { JwtService } from './jwt.service';
import { OtpService } from './otp/otp.service';
import { RefreshTokenService } from './refresh-token.service';

describe('AuthService phone change', () => {
  const prisma = {
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    oAuthAccount: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    otpChallenge: {
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const jwt = {
    sign: jest.fn(),
    verify: jest.fn(),
  };

  const otp = {
    listChannels: jest.fn().mockReturnValue(['email', 'whatsapp']),
    requestOtp: jest.fn(),
    verifyOtpChallenge: jest.fn(),
    requestPhoneChangeOtp: jest.fn(),
    verifyPhoneChangeChallenge: jest.fn(),
    requestPhoneReauthOtp: jest.fn(),
    verifyPhoneReauthChallenge: jest.fn(),
    consumeBoundChallenge: jest.fn(),
    verifyMfaChallenge: jest.fn(),
  };

  const emailNotify = {
    sendPhoneChangedNotice: jest.fn(),
  };

  const refreshTokens = {
    issueTokenPair: jest.fn(),
    rotate: jest.fn(),
    logout: jest.fn(),
    revokeAllForUser: jest.fn(),
  };

  const config = {
    get: jest.fn(),
  };

  const googleTokens = {
    verify: jest.fn(),
  };

  let service: AuthService;
  let passwordHash: string;

  const baseUser = {
    id: 'user-1',
    email: 'a@example.com',
    phone: null as string | null,
    name: null as string | null,
    role: 'USER',
    passwordHash: null as string | null,
    twoFactorEnabled: false,
    oauthAccounts: [] as { provider: string }[],
  };

  beforeAll(async () => {
    passwordHash = await hash('Secret1!', 4);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    config.get.mockImplementation((key: string) =>
      key === 'FEATURE_OAUTH_GOOGLE' ? 'true' : undefined,
    );
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.oAuthAccount.findFirst.mockResolvedValue(null);
    jwt.sign.mockResolvedValue('phone-reauth-token');
    emailNotify.sendPhoneChangedNotice.mockResolvedValue(undefined);
    service = new AuthService(
      prisma as never,
      jwt as unknown as JwtService,
      otp as unknown as OtpService,
      refreshTokens as unknown as RefreshTokenService,
      config as never,
      googleTokens as never,
      emailNotify as never,
    );
  });

  describe('add phone', () => {
    it('requests a WhatsApp OTP without re-authentication when no phone is set', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        return null;
      });
      otp.requestPhoneChangeOtp.mockResolvedValue({
        challengeId: 'chal-phone',
        channel: 'whatsapp',
        purpose: 'phone_change',
        expiresAt: new Date().toISOString(),
      });

      const result = await service.requestPhoneChange(
        'user-1',
        '+92 300 1234567',
      );

      expect(otp.requestPhoneChangeOtp).toHaveBeenCalledWith(
        'user-1',
        '+923001234567',
      );
      expect(result.challengeId).toBe('chal-phone');
      expect(jwt.verify).not.toHaveBeenCalled();
    });

    it('rejects a phone that is invalid for its country code', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });

      await expect(
        service.requestPhoneChange('user-1', '+92300123456'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(otp.requestPhoneChangeOtp).not.toHaveBeenCalled();
    });

    it('rejects a duplicate phone on request', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        if (where.phone === '+923001234567') {
          return { ...baseUser, id: 'user-2', phone: '+923001234567' };
        }
        return null;
      });

      await expect(
        service.requestPhoneChange('user-1', '+923001234567'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(otp.requestPhoneChangeOtp).not.toHaveBeenCalled();
    });

    it('saves the phone after OTP verification without issuing a session', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        return null;
      });
      otp.verifyPhoneChangeChallenge.mockResolvedValue({
        destination: '+923001234567',
      });
      prisma.otpChallenge.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockResolvedValue({
        ...baseUser,
        phone: '+923001234567',
      });

      const result = await service.verifyPhoneChange(
        'user-1',
        'chal-phone',
        '123456',
      );

      expect(result).toEqual(
        expect.objectContaining({
          id: 'user-1',
          phone: '+923001234567',
        }),
      );
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(otp.verifyOtpChallenge).not.toHaveBeenCalled();
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
      expect(emailNotify.sendPhoneChangedNotice).not.toHaveBeenCalled();
      expect(prisma.otpChallenge.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'chal-phone',
            userId: 'user-1',
            purpose: 'phone_change',
            channel: 'whatsapp',
            consumedAt: null,
          }),
        }),
      );
    });
  });

  describe('change phone re-auth', () => {
    const passwordUser = {
      ...baseUser,
      phone: '+923001111111',
      passwordHash: '',
    };

    beforeEach(() => {
      passwordUser.passwordHash = passwordHash;
    });

    it('identifies password re-auth when the account has a password', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...passwordUser,
        oauthAccounts: [{ provider: 'google' }],
      });

      await expect(
        service.identifyPhoneReauth('user-1', 'A@Example.com'),
      ).resolves.toEqual({ method: 'password' });
    });

    it('identifies Google re-auth for a Google-only account', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        phone: '+923001111111',
        oauthAccounts: [{ provider: 'google' }],
      });

      await expect(
        service.identifyPhoneReauth('user-1', 'a@example.com'),
      ).resolves.toEqual({ method: 'google' });
    });

    it('identifies email OTP re-auth for a passwordless account', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        phone: '+923001111111',
      });

      await expect(
        service.identifyPhoneReauth('user-1', 'a@example.com'),
      ).resolves.toEqual({ method: 'email_otp' });
    });

    it('rejects an email that does not match the signed-in account', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...passwordUser,
      });

      await expect(
        service.identifyPhoneReauth('user-1', 'other@example.com'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('issues a 15-minute phone-change reauth token after password verification', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...passwordUser });

      const result = await service.reauthPhoneChangeWithPassword(
        'user-1',
        'Secret1!',
      );

      expect(result).toEqual(
        expect.objectContaining({
          phoneChangeReauthToken: 'phone-reauth-token',
          tokenType: 'Bearer',
        }),
      );
      expect(jwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: 'user-1',
          purpose: 'phone_change_reauth',
          expiresIn: '15m',
        }),
      );
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('requires MFA after password re-auth when 2FA is enabled', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...passwordUser,
        twoFactorEnabled: true,
      });
      otp.requestOtp.mockResolvedValue({
        challengeId: 'chal-mfa',
        channel: 'email',
        purpose: 'mfa',
        expiresAt: new Date().toISOString(),
      });
      jwt.sign.mockResolvedValue('mfa-token');

      const result = await service.reauthPhoneChangeWithPassword(
        'user-1',
        'Secret1!',
      );

      expect(result).toEqual({
        mfaRequired: true,
        mfaToken: 'mfa-token',
        challengeId: 'chal-mfa',
        channel: 'email',
      });
      expect(jwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          purpose: 'mfa_pending',
        }),
      );
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('issues the reauth token after MFA verification', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...passwordUser,
        twoFactorEnabled: true,
      });
      jwt.verify.mockResolvedValue({
        sub: 'user-1',
        purpose: 'mfa_pending',
      });
      otp.verifyMfaChallenge.mockResolvedValue({
        destination: 'a@example.com',
        channel: 'email',
      });

      const result = await service.verifyPhoneReauthMfa(
        'user-1',
        'chal-mfa',
        '123456',
        'mfa-token',
      );

      expect(result).toEqual(
        expect.objectContaining({
          phoneChangeReauthToken: 'phone-reauth-token',
        }),
      );
      expect(otp.verifyOtpChallenge).not.toHaveBeenCalled();
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('rejects Google re-auth when the Google identity is not linked to the current user', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        phone: '+923001111111',
        oauthAccounts: [{ provider: 'google' }],
      });
      googleTokens.verify.mockResolvedValue({
        sub: 'other-google',
        email: 'a@example.com',
      });
      prisma.oAuthAccount.findFirst.mockResolvedValue({
        providerAccountId: 'google-sub',
      });

      await expect(
        service.reauthPhoneChangeWithGoogle('user-1', 'id-token'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('issues a reauth token after matching Google identity', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        phone: '+923001111111',
        oauthAccounts: [{ provider: 'google' }],
      });
      googleTokens.verify.mockResolvedValue({
        sub: 'google-sub',
        email: 'a@example.com',
      });
      prisma.oAuthAccount.findFirst.mockResolvedValue({
        providerAccountId: 'google-sub',
      });

      const result = await service.reauthPhoneChangeWithGoogle(
        'user-1',
        'id-token',
      );

      expect(result).toEqual(
        expect.objectContaining({
          phoneChangeReauthToken: 'phone-reauth-token',
        }),
      );
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('sends a bound email OTP for passwordless re-auth', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        phone: '+923001111111',
      });
      otp.requestPhoneReauthOtp.mockResolvedValue({
        challengeId: 'chal-reauth',
        channel: 'email',
        purpose: 'phone_reauth',
        expiresAt: new Date().toISOString(),
      });

      await service.requestPhoneReauthOtp('user-1');

      expect(otp.requestPhoneReauthOtp).toHaveBeenCalledWith(
        'user-1',
        'a@example.com',
      );
    });
  });

  describe('change phone', () => {
    const existingUser = {
      ...baseUser,
      phone: '+923001111111',
      passwordHash: 'hash',
    };

    it('requires a reauth token before sending a WhatsApp OTP', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...existingUser });

      await expect(
        service.requestPhoneChange('user-1', '+923001234567'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(otp.requestPhoneChangeOtp).not.toHaveBeenCalled();
    });

    it('rejects a reauth token that is not bound to the current user', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...existingUser });
      jwt.verify.mockResolvedValue({
        sub: 'user-2',
        purpose: 'phone_change_reauth',
      });

      await expect(
        service.requestPhoneChange('user-1', '+923001234567', 'stolen-token'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(otp.requestPhoneChangeOtp).not.toHaveBeenCalled();
    });

    it('sends WhatsApp OTP to the new number after valid re-auth', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...existingUser };
        return null;
      });
      jwt.verify.mockResolvedValue({
        sub: 'user-1',
        purpose: 'phone_change_reauth',
      });
      otp.requestPhoneChangeOtp.mockResolvedValue({
        challengeId: 'chal-phone',
        channel: 'whatsapp',
        purpose: 'phone_change',
        expiresAt: new Date().toISOString(),
      });

      await service.requestPhoneChange(
        'user-1',
        '+923001234567',
        'phone-reauth-token',
      );

      expect(otp.requestPhoneChangeOtp).toHaveBeenCalledWith(
        'user-1',
        '+923001234567',
      );
    });

    it('updates the phone atomically and notifies the old email', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...existingUser };
        return null;
      });
      jwt.verify.mockResolvedValue({
        sub: 'user-1',
        purpose: 'phone_change_reauth',
      });
      otp.verifyPhoneChangeChallenge.mockResolvedValue({
        destination: '+923001234567',
      });
      prisma.otpChallenge.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockResolvedValue({
        ...existingUser,
        phone: '+923001234567',
      });

      const result = await service.verifyPhoneChange(
        'user-1',
        'chal-phone',
        '123456',
        'phone-reauth-token',
      );

      expect(result.phone).toBe('+923001234567');
      expect(emailNotify.sendPhoneChangedNotice).toHaveBeenCalledWith(
        'a@example.com',
        '+923001234567',
      );
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
  });
});
