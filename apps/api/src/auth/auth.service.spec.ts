import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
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

describe('AuthService', () => {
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
    requestEmailChangeOtp: jest.fn(),
    verifyEmailChangeChallenge: jest.fn(),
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
    revokeFamily: jest.fn(),
    listSessionsForUser: jest.fn(),
    revokeSessionForUser: jest.fn(),
  };

  const config = {
    get: jest.fn(),
  };

  const googleTokens = {
    verify: jest.fn(),
  };

  let service: AuthService;

  const baseUser = {
    id: 'user-1',
    email: 'a@example.com',
    phone: null as string | null,
    name: null as string | null,
    role: 'USER',
    passwordHash: null as string | null,
    twoFactorEnabled: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    config.get.mockImplementation((key: string) =>
      key === 'FEATURE_OAUTH_GOOGLE' ? 'true' : undefined,
    );
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.oAuthAccount.findFirst.mockResolvedValue(null);
    service = new AuthService(
      prisma as never,
      jwt as unknown as JwtService,
      otp as unknown as OtpService,
      refreshTokens as unknown as RefreshTokenService,
      config as never,
      googleTokens as never,
      emailNotify as never,
    );
    refreshTokens.issueTokenPair.mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
    });
    refreshTokens.revokeAllForUser.mockResolvedValue(1);
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
  });

  describe('password policy', () => {
    it('rejects weak passwords on set', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      await expect(
        service.setPassword('user-1', 'weak'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects weak passwords on reset', async () => {
      jwt.verify.mockResolvedValue({
        sub: 'user-1',
        purpose: 'password_reset',
      });
      await expect(
        service.resetPassword('token', 'noupper1!'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('setPassword / changePassword', () => {
    it('sets password when none exists', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      prisma.user.update.mockImplementation(async ({ data }) => ({
        ...baseUser,
        ...data,
        passwordHash: data.passwordHash,
      }));

      const result = await service.setPassword('user-1', 'Abcdef1!');
      expect(result.hasPassword).toBe(true);
      expect(prisma.user.update).toHaveBeenCalled();
    });

    it('requires current password to change', async () => {
      const passwordHash = await hash('Abcdef1!', 4);
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        passwordHash,
      });

      await expect(
        service.changePassword('user-1', 'Wrong1!', 'Newpass1!'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('changes password and revokes all sessions', async () => {
      const passwordHash = await hash('Abcdef1!', 4);
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        passwordHash,
      });
      prisma.user.update.mockImplementation(async ({ data }) => ({
        ...baseUser,
        passwordHash: data.passwordHash,
        twoFactorEnabled: false,
      }));

      const result = await service.changePassword(
        'user-1',
        'Abcdef1!',
        'Newpass1!',
      );
      expect(result.hasPassword).toBe(true);
      expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('user-1');
    });
  });

  describe('loginWithPassword', () => {
    it('returns access and refresh tokens when 2FA is off', async () => {
      const passwordHash = await hash('Abcdef1!', 4);
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        passwordHash,
        twoFactorEnabled: false,
      });

      const result = await service.loginWithPassword(
        'a@example.com',
        'Abcdef1!',
      );
      expect(result).toMatchObject({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        tokenType: 'Bearer',
      });
      expect(refreshTokens.issueTokenPair).toHaveBeenCalled();
    });

    it('returns MFA challenge when 2FA is on', async () => {
      const passwordHash = await hash('Abcdef1!', 4);
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        passwordHash,
        twoFactorEnabled: true,
      });
      otp.requestOtp.mockResolvedValue({
        challengeId: 'chal-1',
        channel: 'email',
        purpose: 'mfa',
        expiresAt: new Date().toISOString(),
      });
      jwt.sign.mockResolvedValue('mfa-token');

      const result = await service.loginWithPassword(
        'a@example.com',
        'Abcdef1!',
      );
      expect(result).toEqual({
        mfaRequired: true,
        mfaToken: 'mfa-token',
        challengeId: 'chal-1',
        channel: 'email',
      });
      expect(otp.requestOtp).toHaveBeenCalledWith(
        'email',
        'a@example.com',
        'mfa',
      );
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });
  });

  describe('verifyOtp gates', () => {
    it('blocks OTP-alone sign-in when 2FA is enabled', async () => {
      otp.verifyOtpChallenge.mockResolvedValue({
        user: { ...baseUser, twoFactorEnabled: true },
        purpose: 'signin',
      });

      await expect(service.verifyOtp('chal', '123456')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('allows forgot_password login even when 2FA is on', async () => {
      otp.verifyOtpChallenge.mockResolvedValue({
        user: { ...baseUser, twoFactorEnabled: true },
        purpose: 'forgot_password',
      });

      const result = await service.verifyOtp('chal', '123456');
      expect(result).toMatchObject({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        tokenType: 'Bearer',
      });
      expect(refreshTokens.issueTokenPair).toHaveBeenCalled();
    });

    it('completes MFA with valid mfaToken', async () => {
      otp.verifyOtpChallenge.mockResolvedValue({
        user: { ...baseUser, twoFactorEnabled: true, passwordHash: 'x' },
        purpose: 'mfa',
      });
      jwt.verify.mockResolvedValue({
        sub: 'user-1',
        purpose: 'mfa_pending',
      });

      const result = await service.verifyOtp('chal', '123456', 'mfa-token');
      expect(result).toMatchObject({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });
    });

    it('returns passwordChangeToken for password_change purpose', async () => {
      otp.verifyOtpChallenge.mockResolvedValue({
        user: { ...baseUser },
        purpose: 'password_change',
      });
      jwt.sign.mockResolvedValue('pc-token');

      const result = await service.verifyOtp('chal', '123456');
      expect(result).toEqual({
        passwordChangeToken: 'pc-token',
        tokenType: 'Bearer',
      });
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('sets password on signup verify when provided', async () => {
      otp.verifyOtpChallenge.mockResolvedValue({
        user: { ...baseUser },
        purpose: 'signup',
      });
      prisma.user.update.mockImplementation(async ({ data }) => ({
        ...baseUser,
        passwordHash: data.passwordHash,
      }));

      const result = await service.verifyOtp(
        'chal',
        '123456',
        undefined,
        'Abcdef1!',
      );
      expect(prisma.user.update).toHaveBeenCalled();
      expect(result).toMatchObject({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        user: expect.objectContaining({ hasPassword: true }),
      });
    });

    it('rejects weak password on signup verify', async () => {
      otp.verifyOtpChallenge.mockResolvedValue({
        user: { ...baseUser },
        purpose: 'signup',
      });

      await expect(
        service.verifyOtp('chal', '123456', undefined, 'weak'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('allows signup without password (OTP-only)', async () => {
      otp.verifyOtpChallenge.mockResolvedValue({
        user: { ...baseUser },
        purpose: 'signup',
      });

      const result = await service.verifyOtp('chal', '123456');
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });
    });
  });

  describe('refresh / logout / resetPassword', () => {
    it('refresh returns a new pair for the user', async () => {
      refreshTokens.rotate.mockResolvedValue({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        userId: 'user-1',
      });
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });

      const result = await service.refresh('old-refresh');
      expect(result).toMatchObject({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        tokenType: 'Bearer',
        user: expect.objectContaining({ id: 'user-1' }),
      });
    });

    it('logout delegates to refresh token service', async () => {
      await service.logout('refresh-token');
      expect(refreshTokens.logout).toHaveBeenCalledWith('refresh-token');
    });

    it('listSessions returns the current user sessions', async () => {
      refreshTokens.listSessionsForUser.mockResolvedValue([
        {
          id: 'rt-1',
          createdAt: '2026-12-01T00:00:00.000Z',
          lastUsedAt: '2026-12-02T00:00:00.000Z',
          userAgent: 'Browser/1',
          current: true,
        },
      ]);

      await expect(service.listSessions('user-1', 'family-1')).resolves.toEqual(
        {
          sessions: [
            {
              id: 'rt-1',
              createdAt: '2026-12-01T00:00:00.000Z',
              lastUsedAt: '2026-12-02T00:00:00.000Z',
              userAgent: 'Browser/1',
              current: true,
            },
          ],
        },
      );
      expect(refreshTokens.listSessionsForUser).toHaveBeenCalledWith(
        'user-1',
        'family-1',
      );
    });

    it('revokeSession surfaces not-found for a foreign session', async () => {
      refreshTokens.revokeSessionForUser.mockRejectedValue(
        new NotFoundException('Session not found'),
      );

      await expect(
        service.revokeSession('user-1', 'rt-other', 'family-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(refreshTokens.revokeSessionForUser).toHaveBeenCalledWith(
        'user-1',
        'rt-other',
        'family-1',
      );
    });

    it('resetPassword revokes sessions then issues a new pair', async () => {
      jwt.verify.mockResolvedValue({
        sub: 'user-1',
        purpose: 'password_reset',
      });
      prisma.user.update.mockResolvedValue({
        ...baseUser,
        passwordHash: 'new-hash',
      });

      const result = await service.resetPassword('reset-token', 'Abcdef1!');
      expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('user-1');
      expect(refreshTokens.issueTokenPair).toHaveBeenCalled();
      expect(result).toMatchObject({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });
    });

    it('changePasswordWithOtp revokes all sessions', async () => {
      jwt.verify.mockResolvedValue({
        sub: 'user-1',
        purpose: 'password_change',
      });
      prisma.user.update.mockResolvedValue({
        ...baseUser,
        passwordHash: 'new-hash',
      });

      await service.changePasswordWithOtp('pc-token', 'Abcdef1!');
      expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('user-1');
    });
  });

  describe('updateTwoFactor', () => {
    it('requires a password before enabling', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      await expect(
        service.updateTwoFactor('user-1', true),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('enables when password is set', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        passwordHash: 'hash',
      });
      prisma.user.update.mockResolvedValue({
        ...baseUser,
        passwordHash: 'hash',
        twoFactorEnabled: true,
      });

      const result = await service.updateTwoFactor('user-1', true);
      expect(result.twoFactorEnabled).toBe(true);
    });
  });

  describe('email change', () => {
    it('requests an OTP for a new available email', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        return null;
      });
      otp.requestEmailChangeOtp.mockResolvedValue({
        challengeId: 'chal-email',
        channel: 'email',
        purpose: 'email_change',
        expiresAt: new Date().toISOString(),
      });

      const result = await service.requestEmailChange(
        'user-1',
        ' New@Example.com ',
      );

      expect(otp.requestEmailChangeOtp).toHaveBeenCalledWith(
        'user-1',
        'new@example.com',
      );
      expect(result.challengeId).toBe('chal-email');
    });

    it('rejects a duplicate email on request', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        if (where.email === 'taken@example.com') {
          return { ...baseUser, id: 'user-2', email: 'taken@example.com' };
        }
        return null;
      });

      await expect(
        service.requestEmailChange('user-1', 'taken@example.com'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(otp.requestEmailChangeOtp).not.toHaveBeenCalled();
    });

    it('completes email change without issuing a new session', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        return null;
      });
      otp.verifyEmailChangeChallenge.mockResolvedValue({
        destination: 'new@example.com',
      });
      prisma.otpChallenge.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockResolvedValue({
        ...baseUser,
        email: 'new@example.com',
      });

      const result = await service.verifyEmailChange(
        'user-1',
        'chal-email',
        '123456',
      );

      expect(result).toEqual(
        expect.objectContaining({
          id: 'user-1',
          email: 'new@example.com',
        }),
      );
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
      expect(prisma.otpChallenge.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'chal-email',
            userId: 'user-1',
            purpose: 'email_change',
            consumedAt: null,
          }),
        }),
      );
    });

    it('rejects a duplicate email on verify', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        if (where.email === 'taken@example.com') {
          return { ...baseUser, id: 'user-2', email: 'taken@example.com' };
        }
        return null;
      });
      otp.verifyEmailChangeChallenge.mockResolvedValue({
        destination: 'taken@example.com',
      });

      await expect(
        service.verifyEmailChange('user-1', 'chal-email', '123456'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects a wrong OTP', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      otp.verifyEmailChangeChallenge.mockRejectedValue(
        new UnauthorizedException('Invalid or expired code'),
      );

      await expect(
        service.verifyEmailChange('user-1', 'chal-email', '000000'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects an expired OTP', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      otp.verifyEmailChangeChallenge.mockRejectedValue(
        new UnauthorizedException('Code expired'),
      );

      await expect(
        service.verifyEmailChange('user-1', 'chal-email', '123456'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rolls back when the email update fails', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        return null;
      });
      otp.verifyEmailChangeChallenge.mockResolvedValue({
        destination: 'new@example.com',
      });
      prisma.otpChallenge.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockRejectedValue(new Error('update failed'));

      await expect(
        service.verifyEmailChange('user-1', 'chal-email', '123456'),
      ).rejects.toThrow('update failed');
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('maps unique constraint failures to ConflictException', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        return null;
      });
      otp.verifyEmailChangeChallenge.mockResolvedValue({
        destination: 'new@example.com',
      });
      prisma.otpChallenge.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.update.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.verifyEmailChange('user-1', 'chal-email', '123456'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects a challenge that is already consumed or unavailable', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }) => {
        if (where.id === 'user-1') return { ...baseUser };
        return null;
      });
      otp.verifyEmailChangeChallenge.mockResolvedValue({
        destination: 'new@example.com',
      });
      prisma.otpChallenge.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.verifyEmailChange('user-1', 'chal-email', '123456'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });
  });

  describe('me', () => {
    it('reports a Google-only account with no password', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        oauthAccounts: [{ provider: 'google' }],
      });

      await expect(service.me('user-1')).resolves.toMatchObject({
        hasGoogle: true,
        hasPassword: false,
        twoFactorEnabled: false,
      });
    });

    it('keeps Google linked after a password is set', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        oauthAccounts: [{ provider: 'google' }],
      });
      prisma.user.update.mockImplementation(async ({ data }) => ({
        ...baseUser,
        passwordHash: data.passwordHash,
      }));
      prisma.oAuthAccount.findFirst.mockResolvedValue({ id: 'oauth-1' });

      const result = await service.setPassword('user-1', 'Abcdef1!');
      expect(result).toMatchObject({
        hasPassword: true,
        hasGoogle: true,
      });
    });
  });

  describe('exchangeOAuth google', () => {
    const identity = {
      sub: 'google-sub-1',
      email: 'person@example.com',
      name: 'Person',
    };

    function createdUser() {
      return {
        ...baseUser,
        id: 'user-new',
        email: identity.email,
        name: identity.name,
      };
    }

    it('creates a user from the verified token and ignores browser identity', async () => {
      googleTokens.verify.mockResolvedValue(identity);
      prisma.oAuthAccount.findUnique.mockResolvedValue(null);
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(createdUser());

      const result = await service.exchangeOAuth({
        provider: 'google',
        idToken: 'valid-token',
        email: 'attacker@evil.com',
        providerAccountId: 'forged-sub',
        name: 'Attacker',
      });

      expect(googleTokens.verify).toHaveBeenCalledWith('valid-token');
      expect(prisma.user.create).toHaveBeenCalledWith({
        data: {
          email: identity.email,
          name: identity.name,
          role: 'USER',
        },
      });
      expect(prisma.oAuthAccount.create).toHaveBeenCalledWith({
        data: {
          provider: 'google',
          providerAccountId: identity.sub,
          userId: 'user-new',
        },
      });
      expect(result).toMatchObject({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });
    });

    it('signs in a returning Google user without creating another account', async () => {
      googleTokens.verify.mockResolvedValue(identity);
      prisma.oAuthAccount.findUnique.mockResolvedValue({ user: baseUser });

      const result = await service.exchangeOAuth({
        provider: 'google',
        idToken: 'valid-token',
      });

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.oAuthAccount.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({ accessToken: 'access-token' });
    });

    it('rejects a Google email that already belongs to an unlinked account', async () => {
      googleTokens.verify.mockResolvedValue(identity);
      prisma.oAuthAccount.findUnique.mockResolvedValue(null);
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        email: identity.email,
      });

      await expect(
        service.exchangeOAuth({
          provider: 'google',
          idToken: 'valid-token',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.oAuthAccount.create).not.toHaveBeenCalled();
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('does not create a user when token verification fails', async () => {
      googleTokens.verify.mockRejectedValue(
        new UnauthorizedException('Invalid Google token'),
      );

      await expect(
        service.exchangeOAuth({
          provider: 'google',
          idToken: 'bad-token',
          email: 'attacker@evil.com',
          providerAccountId: 'forged-sub',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.oAuthAccount.create).not.toHaveBeenCalled();
    });

    it('rejects a Google exchange when the feature flag is off', async () => {
      config.get.mockImplementation((key: string) =>
        key === 'FEATURE_OAUTH_GOOGLE' ? 'false' : undefined,
      );

      await expect(
        service.exchangeOAuth({
          provider: 'google',
          idToken: 'valid-token',
          email: 'attacker@evil.com',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(googleTokens.verify).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('requires an MFA challenge for a returning Google user with 2FA', async () => {
      googleTokens.verify.mockResolvedValue(identity);
      prisma.oAuthAccount.findUnique.mockResolvedValue({
        user: { ...baseUser, twoFactorEnabled: true },
      });
      otp.requestOtp.mockResolvedValue({
        challengeId: 'chal-1',
        channel: 'email',
        purpose: 'mfa',
        expiresAt: new Date().toISOString(),
      });
      jwt.sign.mockResolvedValue('mfa-token');

      const result = await service.exchangeOAuth({
        provider: 'google',
        idToken: 'valid-token',
      });

      expect(result).toEqual({
        mfaRequired: true,
        mfaToken: 'mfa-token',
        challengeId: 'chal-1',
        channel: 'email',
      });
      expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    });

    it('rejects a Google exchange that has no id token', async () => {
      await expect(
        service.exchangeOAuth({
          provider: 'google',
          email: 'attacker@evil.com',
          providerAccountId: 'forged-sub',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(googleTokens.verify).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('does not verify Google tokens for the Apple scaffold', async () => {
      prisma.oAuthAccount.findUnique.mockResolvedValue({ user: baseUser });

      await service.exchangeOAuth({
        provider: 'apple',
        providerAccountId: 'apple-sub',
        email: 'other@example.com',
      });

      expect(googleTokens.verify).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(refreshTokens.issueTokenPair).toHaveBeenCalled();
    });
  });
});
