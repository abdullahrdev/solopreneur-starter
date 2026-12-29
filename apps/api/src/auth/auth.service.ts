import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compare, hash } from 'bcryptjs';
import type {
  AuthTokenResponse,
  AuthUser,
  OAuthExchangePayload,
  OtpChannelId,
  OtpPurpose,
  OtpRequestResponse,
  PasswordChangeTokenResponse,
  PasswordLoginMfaResponse,
  PasswordLoginResponse,
  PhoneReauthIdentifyResponse,
  PhoneReauthMethod,
  PhoneReauthResponse,
  UserRole,
  UserSessionListResponse,
} from '@starter/shared';
import { normalizeValidE164Phone, validatePassword } from '@starter/shared';
import type { Env } from '../config/env.schema';
import { resolveFeatureFlags } from '../config/features';
import { PrismaService } from '../prisma/prisma.service';
import { EmailNotifyService } from './email-notify.service';
import { GoogleIdTokenVerifier } from './google-id-token.verifier';
import { JwtService } from './jwt.service';
import { OtpService } from './otp/otp.service';
import { RefreshTokenService } from './refresh-token.service';

type DbUser = {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  role: string;
  passwordHash: string | null;
  twoFactorEnabled: boolean;
  oauthAccounts?: { provider: string }[];
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly otp: OtpService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly config: ConfigService<Env, true>,
    private readonly googleTokens: GoogleIdTokenVerifier,
    private readonly emailNotify: EmailNotifyService,
  ) {}

  listOtpChannels() {
    return this.otp.listChannels();
  }

  requestOtp(
    channel: OtpChannelId,
    destination: string,
    purpose: OtpPurpose = 'signin',
  ): Promise<OtpRequestResponse> {
    return this.otp.requestOtp(channel, destination, purpose);
  }

  async verifyOtp(
    challengeId: string,
    code: string,
    mfaToken?: string,
    password?: string,
    userAgent?: string | null,
  ): Promise<AuthTokenResponse | PasswordChangeTokenResponse> {
    const verified = await this.otp.verifyOtpChallenge(challengeId, code);
    let user = verified.user;
    const { purpose } = verified;

    // #region agent log
    fetch('http://127.0.0.1:7713/ingest/1c62e365-7647-4e60-9223-b8685e689eac', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Debug-Session-Id': '7d0e7c',
      },
      body: JSON.stringify({
        sessionId: '7d0e7c',
        runId: 'post-fix',
        hypothesisId: 'A',
        location: 'auth.service.ts:verifyOtp:entry',
        message: 'OTP verify after challenge',
        data: {
          purpose,
          twoFactorEnabled: Boolean(user.twoFactorEnabled),
          hasMfaToken: Boolean(mfaToken),
          hasPassword: Boolean(password),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => undefined);
    // #endregion

    if (purpose === 'mfa') {
      if (!mfaToken) {
        throw new BadRequestException(
          'mfaToken is required for MFA verification',
        );
      }
      let payload;
      try {
        payload = await this.jwt.verify(mfaToken);
      } catch {
        throw new UnauthorizedException('Invalid MFA token');
      }
      if (payload.purpose !== 'mfa_pending' || payload.sub !== user.id) {
        throw new UnauthorizedException('Invalid MFA token');
      }
      return this.issueSession(user, userAgent);
    }

    // password_change: issue short-lived token for set-new-password flows (settings / future forced reset).
    // forgot_password intentionally does NOT force a password change today — it signs the user in below.
    if (purpose === 'password_change') {
      const passwordChangeToken = await this.jwt.sign({
        sub: user.id,
        email: user.email,
        phone: user.phone,
        role: user.role as UserRole,
        purpose: 'password_change',
        expiresIn: '15m',
      });
      // #region agent log
      fetch(
        'http://127.0.0.1:7713/ingest/1c62e365-7647-4e60-9223-b8685e689eac',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Debug-Session-Id': '7d0e7c',
          },
          body: JSON.stringify({
            sessionId: '7d0e7c',
            runId: 'post-fix',
            hypothesisId: 'E',
            location: 'auth.service.ts:verifyOtp:passwordChangeToken',
            message: 'Issued passwordChangeToken for password_change',
            data: {
              purpose,
              twoFactorEnabled: Boolean(user.twoFactorEnabled),
            },
            timestamp: Date.now(),
          }),
        },
      ).catch(() => undefined);
      // #endregion
      return {
        passwordChangeToken,
        tokenType: 'Bearer',
      };
    }

    if (purpose === 'signup' && password) {
      this.assertPasswordPolicy(password);
      const passwordHash = await hash(password, 10);
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash },
      });
    }

    // OTP-only sign-in is blocked when 2FA is on. forgot_password is recovery login and is allowed.
    if (purpose === 'signin' && user.twoFactorEnabled) {
      // #region agent log
      fetch(
        'http://127.0.0.1:7713/ingest/1c62e365-7647-4e60-9223-b8685e689eac',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Debug-Session-Id': '7d0e7c',
          },
          body: JSON.stringify({
            sessionId: '7d0e7c',
            runId: 'post-fix',
            hypothesisId: 'B',
            location: 'auth.service.ts:verifyOtp:2fa-gate',
            message: 'Blocked OTP sign-in by 2FA gate',
            data: {
              purpose,
              twoFactorEnabled: true,
            },
            timestamp: Date.now(),
          }),
        },
      ).catch(() => undefined);
      // #endregion
      throw new UnauthorizedException(
        'Two-factor authentication is enabled. Sign in with your password, then enter the OTP.',
      );
    }

    // #region agent log
    fetch('http://127.0.0.1:7713/ingest/1c62e365-7647-4e60-9223-b8685e689eac', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Debug-Session-Id': '7d0e7c',
      },
      body: JSON.stringify({
        sessionId: '7d0e7c',
        runId: 'post-fix',
        hypothesisId: 'C',
        location: 'auth.service.ts:verifyOtp:issueSession',
        message: 'Issuing session after OTP verify',
        data: {
          purpose,
          twoFactorEnabled: Boolean(user.twoFactorEnabled),
          isForgotPasswordRecovery: purpose === 'forgot_password',
        },
        timestamp: Date.now(),
      }),
    }).catch(() => undefined);
    // #endregion

    return this.issueSession(user, userAgent);
  }

  async exchangeOAuth(
    payload: OAuthExchangePayload,
    userAgent?: string | null,
  ): Promise<PasswordLoginResponse> {
    if (payload.provider === 'google') {
      return this.exchangeGoogle(payload, userAgent);
    }

    if (!payload.providerAccountId?.trim()) {
      throw new BadRequestException('providerAccountId is required');
    }

    const existing = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider: payload.provider,
          providerAccountId: payload.providerAccountId,
        },
      },
      include: { user: true },
    });

    let user = existing?.user;
    if (!user) {
      const email = payload.email?.trim().toLowerCase() || null;
      if (email) {
        user =
          (await this.prisma.user.findUnique({ where: { email } })) ??
          undefined;
      }
      if (!user) {
        user = await this.prisma.user.create({
          data: {
            email,
            name: payload.name ?? null,
            role: 'USER',
          },
        });
      }
      await this.prisma.oAuthAccount.create({
        data: {
          provider: payload.provider,
          providerAccountId: payload.providerAccountId,
          userId: user.id,
        },
      });
    }

    return this.issueSession(user, userAgent);
  }

  async loginWithPassword(
    destination: string,
    password: string,
    userAgent?: string | null,
  ): Promise<PasswordLoginResponse> {
    const trimmed = destination?.trim();
    if (!trimmed || !password) {
      throw new BadRequestException('destination and password are required');
    }

    const user = await this.findUserByDestination(trimmed);
    if (!user?.passwordHash) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const matches = await compare(password, user.passwordHash);
    if (!matches) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!user.twoFactorEnabled) {
      return this.issueSession(user, userAgent);
    }

    return this.beginMfa(user);
  }

  async setPassword(userId: string, password: string): Promise<AuthUser> {
    this.assertPasswordPolicy(password);
    const user = await this.requireUser(userId);
    if (user.passwordHash) {
      throw new BadRequestException(
        'Password already set — use change password instead',
      );
    }
    const passwordHash = await hash(password, 10);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
    return await this.toAuthUser(updated);
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<AuthUser> {
    this.assertPasswordPolicy(newPassword);
    const user = await this.requireUser(userId);
    if (!user.passwordHash) {
      throw new BadRequestException(
        'No password set — use set password instead',
      );
    }
    const matches = await compare(currentPassword, user.passwordHash);
    if (!matches) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const passwordHash = await hash(newPassword, 10);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
    await this.refreshTokens.revokeAllForUser(userId);
    return await this.toAuthUser(updated);
  }

  async changePasswordWithOtp(
    passwordChangeToken: string,
    password: string,
  ): Promise<AuthUser> {
    this.assertPasswordPolicy(password);
    let payload;
    try {
      payload = await this.jwt.verify(passwordChangeToken);
    } catch {
      throw new UnauthorizedException('Invalid password change token');
    }
    if (payload.purpose !== 'password_change' || !payload.sub) {
      throw new UnauthorizedException('Invalid password change token');
    }
    const passwordHash = await hash(password, 10);
    const updated = await this.prisma.user.update({
      where: { id: payload.sub },
      data: { passwordHash },
    });
    await this.refreshTokens.revokeAllForUser(payload.sub);
    return await this.toAuthUser(updated);
  }

  async resetPassword(
    resetToken: string,
    password: string,
    userAgent?: string | null,
  ) {
    this.assertPasswordPolicy(password);
    let payload;
    try {
      payload = await this.jwt.verify(resetToken);
    } catch {
      throw new UnauthorizedException('Invalid reset token');
    }
    if (payload.purpose !== 'password_reset' || !payload.sub) {
      throw new UnauthorizedException('Invalid reset token');
    }

    const passwordHash = await hash(password, 10);
    const user = await this.prisma.user.update({
      where: { id: payload.sub },
      data: { passwordHash },
    });

    await this.refreshTokens.revokeAllForUser(user.id);
    return this.issueSession(user, userAgent);
  }

  async updateTwoFactor(userId: string, enabled: boolean): Promise<AuthUser> {
    const user = await this.requireUser(userId);
    if (enabled && !user.passwordHash) {
      throw new BadRequestException(
        'Set a password before enabling two-factor authentication',
      );
    }
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: enabled },
    });
    return await this.toAuthUser(updated);
  }

  async me(userId: string): Promise<AuthUser> {
    const user = await this.requireUser(userId);
    return await this.toAuthUser(user);
  }

  async requestEmailChange(
    userId: string,
    email: string,
  ): Promise<OtpRequestResponse> {
    const user = await this.requireUser(userId);
    const normalized = this.normalizeEmail(email);

    if (user.email === normalized) {
      throw new BadRequestException('Email is already set on this account');
    }

    await this.assertEmailAvailable(normalized, userId);
    return this.otp.requestEmailChangeOtp(userId, normalized);
  }

  async verifyEmailChange(
    userId: string,
    challengeId: string,
    code: string,
  ): Promise<AuthUser> {
    await this.requireUser(userId);
    const { destination } = await this.otp.verifyEmailChangeChallenge(
      userId,
      challengeId,
      code,
    );

    await this.assertEmailAvailable(destination, userId);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const consumed = await tx.otpChallenge.updateMany({
          where: {
            id: challengeId,
            userId,
            purpose: 'email_change',
            channel: 'email',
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

        return tx.user.update({
          where: { id: userId },
          data: { email: destination },
        });
      });

      return this.toAuthUser(updated);
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('That email is already in use');
      }
      throw error;
    }
  }

  async identifyPhoneReauth(
    userId: string,
    email: string,
  ): Promise<PhoneReauthIdentifyResponse> {
    const user = await this.requireUser(userId);
    this.assertPhoneReauthEmail(user, email);
    return { method: this.phoneReauthMethod(user) };
  }

  async reauthPhoneChangeWithPassword(
    userId: string,
    password: string,
  ): Promise<PhoneReauthResponse> {
    const user = await this.requireUser(userId);
    if (this.phoneReauthMethod(user) !== 'password') {
      throw new BadRequestException(
        'Password re-authentication is not available',
      );
    }
    if (!user.passwordHash) {
      throw new UnauthorizedException('Invalid credentials');
    }
    const matches = await compare(password, user.passwordHash);
    if (!matches) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return this.completePhoneReauth(user);
  }

  async reauthPhoneChangeWithGoogle(
    userId: string,
    idToken: string,
  ): Promise<PhoneReauthResponse> {
    this.assertGoogleEnabled();
    const user = await this.requireUser(userId);
    if (this.phoneReauthMethod(user) !== 'google') {
      throw new BadRequestException(
        'Google re-authentication is not available',
      );
    }

    const identity = await this.googleTokens.verify(idToken);
    const linked = await this.prisma.oAuthAccount.findFirst({
      where: { userId, provider: 'google' },
    });
    if (!linked || linked.providerAccountId !== identity.sub) {
      throw new UnauthorizedException(
        'Google account does not match this user',
      );
    }
    return this.completePhoneReauth(user);
  }

  async requestPhoneReauthOtp(userId: string): Promise<OtpRequestResponse> {
    const user = await this.requireUser(userId);
    if (this.phoneReauthMethod(user) !== 'email_otp') {
      throw new BadRequestException(
        'Email OTP re-authentication is not available',
      );
    }
    if (!user.email) {
      throw new BadRequestException('No email on account to send a code');
    }
    return this.otp.requestPhoneReauthOtp(userId, user.email);
  }

  async verifyPhoneReauthOtp(
    userId: string,
    challengeId: string,
    code: string,
  ): Promise<PhoneReauthResponse> {
    const user = await this.requireUser(userId);
    if (this.phoneReauthMethod(user) !== 'email_otp') {
      throw new BadRequestException(
        'Email OTP re-authentication is not available',
      );
    }
    await this.otp.verifyPhoneReauthChallenge(userId, challengeId, code);
    await this.otp.consumeBoundChallenge(
      userId,
      challengeId,
      'phone_reauth',
      'email',
    );
    return this.completePhoneReauth(user);
  }

  async verifyPhoneReauthMfa(
    userId: string,
    challengeId: string,
    code: string,
    mfaToken: string,
  ): Promise<PhoneReauthResponse> {
    const user = await this.requireUser(userId);
    let payload;
    try {
      payload = await this.jwt.verify(mfaToken);
    } catch {
      throw new UnauthorizedException('Invalid MFA token');
    }
    if (payload.purpose !== 'mfa_pending' || payload.sub !== user.id) {
      throw new UnauthorizedException('Invalid MFA token');
    }

    const verified = await this.otp.verifyMfaChallenge(challengeId, code);
    const expectedDestination =
      verified.channel === 'email' ? user.email : user.phone;
    if (!expectedDestination || verified.destination !== expectedDestination) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    return this.issuePhoneChangeReauthToken(user);
  }

  async requestPhoneChange(
    userId: string,
    phone: string,
    reauthToken?: string,
  ): Promise<OtpRequestResponse> {
    const user = await this.requireUser(userId);
    const normalized = this.normalizeContactPhone(phone);

    if (user.phone === normalized) {
      throw new BadRequestException('Phone is already set on this account');
    }
    if (user.phone) {
      await this.assertPhoneChangeReauth(userId, reauthToken);
    }

    await this.assertPhoneAvailable(normalized, userId);
    return this.otp.requestPhoneChangeOtp(userId, normalized);
  }

  async verifyPhoneChange(
    userId: string,
    challengeId: string,
    code: string,
    reauthToken?: string,
  ): Promise<AuthUser> {
    const user = await this.requireUser(userId);
    const previousPhone = user.phone;
    if (previousPhone) {
      await this.assertPhoneChangeReauth(userId, reauthToken);
    }

    const { destination } = await this.otp.verifyPhoneChangeChallenge(
      userId,
      challengeId,
      code,
    );
    await this.assertPhoneAvailable(destination, userId);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const consumed = await tx.otpChallenge.updateMany({
          where: {
            id: challengeId,
            userId,
            purpose: 'phone_change',
            channel: 'whatsapp',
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

        return tx.user.update({
          where: { id: userId },
          data: { phone: destination },
        });
      });

      if (previousPhone && user.email) {
        await this.emailNotify
          .sendPhoneChangedNotice(user.email, destination)
          .catch(() => undefined);
      }

      return this.toAuthUser(updated);
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('That phone is already in use');
      }
      throw error;
    }
  }

  async refresh(
    refreshToken: string,
    userAgent?: string | null,
  ): Promise<AuthTokenResponse> {
    if (!refreshToken?.trim()) {
      throw new BadRequestException('refreshToken is required');
    }
    const pair = await this.refreshTokens.rotate(refreshToken, userAgent);
    const user = await this.requireUser(pair.userId);
    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: 'Bearer',
      user: await this.toAuthUser(user),
    };
  }

  async logout(refreshToken?: string) {
    await this.refreshTokens.logout(refreshToken);
    return { ok: true };
  }

  revokeAllSessions(userId: string) {
    return this.refreshTokens.revokeAllForUser(userId);
  }

  listSessions(
    userId: string,
    currentSid?: string,
  ): Promise<UserSessionListResponse> {
    return this.refreshTokens
      .listSessionsForUser(userId, currentSid)
      .then((sessions) => ({ sessions }));
  }

  revokeSession(userId: string, sessionId: string, currentSid?: string) {
    return this.refreshTokens.revokeSessionForUser(
      userId,
      sessionId,
      currentSid,
    );
  }

  private assertGoogleEnabled() {
    const enabled = resolveFeatureFlags({
      FEATURE_OAUTH_GOOGLE: this.config.get('FEATURE_OAUTH_GOOGLE', {
        infer: true,
      }),
    }).oauthGoogle;
    if (!enabled) {
      throw new ForbiddenException('Google sign-in is not enabled');
    }
  }

  private async exchangeGoogle(
    payload: OAuthExchangePayload,
    userAgent?: string | null,
  ): Promise<PasswordLoginResponse> {
    this.assertGoogleEnabled();
    const idToken = payload.idToken?.trim();
    if (!idToken) {
      throw new BadRequestException('idToken is required');
    }

    const identity = await this.googleTokens.verify(idToken);
    const linked = await this.findGoogleAccount(identity.sub);
    if (linked) {
      return this.completeGoogleSignIn(linked, userAgent);
    }

    const emailOwner = await this.prisma.user.findUnique({
      where: { email: identity.email },
    });
    if (emailOwner) {
      throw new ConflictException(
        'An account with this email already exists. Sign in with your password.',
      );
    }

    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email: identity.email,
            name: identity.name,
            role: 'USER',
          },
        });
        await tx.oAuthAccount.create({
          data: {
            provider: 'google',
            providerAccountId: identity.sub,
            userId: created.id,
          },
        });
        return created;
      });
      return this.issueSession(user, userAgent);
    } catch (error) {
      if (!isUniqueConflict(error)) {
        throw error;
      }
      const raced = await this.findGoogleAccount(identity.sub);
      if (raced) {
        return this.completeGoogleSignIn(raced, userAgent);
      }
      throw new ConflictException(
        'An account with this email already exists. Sign in with your password.',
      );
    }
  }

  private findGoogleAccount(providerAccountId: string) {
    return this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider: 'google',
          providerAccountId,
        },
      },
      include: { user: true },
    });
  }

  private completeGoogleSignIn(
    linked: { user: DbUser },
    userAgent?: string | null,
  ): Promise<PasswordLoginResponse> {
    if (linked.user.twoFactorEnabled) {
      return this.beginMfa(linked.user);
    }
    return this.issueSession(linked.user, userAgent);
  }

  private async beginMfa(user: DbUser): Promise<PasswordLoginMfaResponse> {
    const channel = this.preferredOtpChannel(user);
    const otpDestination =
      channel === 'email' ? (user.email as string) : (user.phone as string);
    const challenge = await this.otp.requestOtp(channel, otpDestination, 'mfa');
    const mfaToken = await this.jwt.sign({
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role as UserRole,
      purpose: 'mfa_pending',
      expiresIn: '10m',
    });
    return {
      mfaRequired: true,
      mfaToken,
      challengeId: challenge.challengeId,
      channel: challenge.channel,
    };
  }

  private async issueSession(
    user: {
      id: string;
      email: string | null;
      phone: string | null;
      name: string | null;
      role: string;
      passwordHash?: string | null;
      twoFactorEnabled?: boolean;
    },
    userAgent?: string | null,
  ): Promise<AuthTokenResponse> {
    const pair = await this.refreshTokens.issueTokenPair(user, userAgent);
    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      tokenType: 'Bearer',
      user: await this.toAuthUser(user),
    };
  }

  private assertPasswordPolicy(password: string) {
    const result = validatePassword(password ?? '');
    if (!result.ok) {
      throw new BadRequestException(result.message);
    }
  }

  private async requireUser(userId: string): Promise<DbUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { oauthAccounts: { select: { provider: true } } },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return user;
  }

  private normalizeEmail(email: string): string {
    const trimmed = email?.trim() ?? '';
    if (!trimmed) {
      throw new BadRequestException('email is required');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new BadRequestException('Invalid email');
    }
    return trimmed.toLowerCase();
  }

  private async assertEmailAvailable(email: string, userId: string) {
    const owner = await this.prisma.user.findUnique({ where: { email } });
    if (owner && owner.id !== userId) {
      throw new ConflictException('That email is already in use');
    }
  }

  private normalizeContactPhone(phone: string): string {
    const normalized = normalizeValidE164Phone(phone ?? '');
    if (!normalized) {
      throw new BadRequestException(
        'Phone must be a valid number for its country code',
      );
    }
    return normalized;
  }

  private async assertPhoneAvailable(phone: string, userId: string) {
    const owner = await this.prisma.user.findUnique({ where: { phone } });
    if (owner && owner.id !== userId) {
      throw new ConflictException('That phone is already in use');
    }
  }

  private assertPhoneReauthEmail(user: DbUser, email: string) {
    const normalized = this.normalizeEmail(email);
    if (!user.email || user.email !== normalized) {
      throw new BadRequestException('Email does not match this account');
    }
  }

  private phoneReauthMethod(user: DbUser): PhoneReauthMethod {
    if (user.passwordHash) return 'password';
    if (user.oauthAccounts?.some((account) => account.provider === 'google')) {
      return 'google';
    }
    return 'email_otp';
  }

  private async completePhoneReauth(
    user: DbUser,
  ): Promise<PhoneReauthResponse> {
    if (user.twoFactorEnabled) {
      return this.beginMfa(user);
    }
    return this.issuePhoneChangeReauthToken(user);
  }

  private async issuePhoneChangeReauthToken(
    user: DbUser,
  ): Promise<PhoneReauthResponse> {
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const phoneChangeReauthToken = await this.jwt.sign({
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role as UserRole,
      purpose: 'phone_change_reauth',
      expiresIn: '15m',
    });
    return {
      phoneChangeReauthToken,
      tokenType: 'Bearer',
      expiresAt,
    };
  }

  private async assertPhoneChangeReauth(
    userId: string,
    reauthToken?: string,
  ): Promise<void> {
    if (!reauthToken?.trim()) {
      throw new ForbiddenException('Re-authentication is required');
    }
    let payload;
    try {
      payload = await this.jwt.verify(reauthToken);
    } catch {
      throw new ForbiddenException('Re-authentication is required');
    }
    if (payload.purpose !== 'phone_change_reauth' || payload.sub !== userId) {
      throw new ForbiddenException('Re-authentication is required');
    }
  }

  private async findUserByDestination(
    destination: string,
  ): Promise<DbUser | null> {
    if (destination.includes('@')) {
      return this.prisma.user.findUnique({
        where: { email: destination.toLowerCase() },
      });
    }
    const phone = destination.replace(/[\s-]/g, '');
    return this.prisma.user.findUnique({ where: { phone } });
  }

  private preferredOtpChannel(user: DbUser): OtpChannelId {
    const channels = this.otp.listChannels();
    if (user.email && channels.includes('email')) {
      return 'email';
    }
    if (user.phone && channels.includes('whatsapp')) {
      return 'whatsapp';
    }
    if (user.email) {
      return 'email';
    }
    if (user.phone) {
      return 'whatsapp';
    }
    throw new BadRequestException(
      'No email or phone on account to send MFA code',
    );
  }

  private async toAuthUser(user: {
    id: string;
    email: string | null;
    phone: string | null;
    name: string | null;
    role: string;
    passwordHash?: string | null;
    twoFactorEnabled?: boolean;
    oauthAccounts?: { provider: string }[];
  }): Promise<AuthUser> {
    const hasGoogle =
      user.oauthAccounts !== undefined
        ? user.oauthAccounts.some((account) => account.provider === 'google')
        : Boolean(
            await this.prisma.oAuthAccount.findFirst({
              where: { userId: user.id, provider: 'google' },
              select: { id: true },
            }),
          );

    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      name: user.name,
      role: user.role as UserRole,
      hasPassword: Boolean(user.passwordHash),
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
      hasGoogle,
    };
  }
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}
