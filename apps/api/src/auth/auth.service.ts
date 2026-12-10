import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { compare, hash } from 'bcryptjs';
import type {
  AuthTokenResponse,
  AuthUser,
  OAuthExchangePayload,
  OtpChannelId,
  OtpPurpose,
  OtpRequestResponse,
  PasswordChangeTokenResponse,
  PasswordLoginResponse,
  UserRole,
} from '@starter/shared';
import { validatePassword } from '@starter/shared';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from './jwt.service';
import { OtpService } from './otp/otp.service';

type DbUser = {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  role: string;
  passwordHash: string | null;
  twoFactorEnabled: boolean;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly otp: OtpService,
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
  ): Promise<AuthTokenResponse | PasswordChangeTokenResponse> {
    const verified = await this.otp.verifyOtpChallenge(challengeId, code);
    let user = verified.user;
    const { purpose } = verified;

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
      const accessToken = await this.signAccess(user);
      return {
        accessToken,
        tokenType: 'Bearer',
        user: this.toAuthUser(user),
      };
    }

    if (purpose === 'password_change') {
      const passwordChangeToken = await this.jwt.sign({
        sub: user.id,
        email: user.email,
        phone: user.phone,
        role: user.role as UserRole,
        purpose: 'password_change',
        expiresIn: '15m',
      });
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

    if (
      (purpose === 'signin' || purpose === 'forgot_password') &&
      user.twoFactorEnabled
    ) {
      throw new UnauthorizedException(
        'Two-factor authentication is enabled. Sign in with your password, then enter the OTP.',
      );
    }

    // forgot_password is treated as normal OTP sign-in (no forced password reset)
    const accessToken = await this.signAccess(user);
    return {
      accessToken,
      tokenType: 'Bearer',
      user: this.toAuthUser(user),
    };
  }

  async exchangeOAuth(
    payload: OAuthExchangePayload,
  ): Promise<AuthTokenResponse> {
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

    const accessToken = await this.signAccess(user);
    return {
      accessToken,
      tokenType: 'Bearer',
      user: this.toAuthUser(user),
    };
  }

  async loginWithPassword(
    destination: string,
    password: string,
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
      const accessToken = await this.signAccess(user);
      return {
        accessToken,
        tokenType: 'Bearer',
        user: this.toAuthUser(user),
      };
    }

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
    return this.toAuthUser(updated);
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
    return this.toAuthUser(updated);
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
    return this.toAuthUser(updated);
  }

  async resetPassword(resetToken: string, password: string) {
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

    const accessToken = await this.signAccess(user);
    return {
      accessToken,
      tokenType: 'Bearer' as const,
      user: this.toAuthUser(user),
    };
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
    return this.toAuthUser(updated);
  }

  async me(userId: string): Promise<AuthUser> {
    const user = await this.requireUser(userId);
    return this.toAuthUser(user);
  }

  logout() {
    return { ok: true };
  }

  private assertPasswordPolicy(password: string) {
    const result = validatePassword(password ?? '');
    if (!result.ok) {
      throw new BadRequestException(result.message);
    }
  }

  private async requireUser(userId: string): Promise<DbUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return user;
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

  private async signAccess(user: {
    id: string;
    email: string | null;
    phone: string | null;
    role: string;
  }) {
    return this.jwt.sign({
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role as UserRole,
      purpose: 'access',
    });
  }

  private toAuthUser(user: {
    id: string;
    email: string | null;
    phone: string | null;
    name: string | null;
    role: string;
    passwordHash?: string | null;
    twoFactorEnabled?: boolean;
  }): AuthUser {
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      name: user.name,
      role: user.role as UserRole,
      hasPassword: Boolean(user.passwordHash),
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
    };
  }
}
