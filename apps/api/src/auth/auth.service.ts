import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { hash } from 'bcryptjs';
import type {
  AuthTokenResponse,
  AuthUser,
  OAuthExchangePayload,
  OtpChannelId,
  OtpPurpose,
  OtpRequestResponse,
  UserRole,
} from '@starter/shared';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from './jwt.service';
import { OtpService } from './otp/otp.service';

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
  ): Promise<AuthTokenResponse> {
    const { user, purpose } = await this.otp.verifyOtpChallenge(
      challengeId,
      code,
    );

    if (purpose === 'forgot_password') {
      const resetToken = await this.jwt.sign({
        sub: user.id,
        email: user.email,
        phone: user.phone,
        role: user.role as UserRole,
        purpose: 'password_reset',
        expiresIn: '15m',
      });
      const accessToken = await this.signAccess(user);
      return {
        accessToken,
        tokenType: 'Bearer',
        user: this.toAuthUser(user),
        resetToken,
      };
    }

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

  async resetPassword(resetToken: string, password: string) {
    if (!password || password.length < 8) {
      throw new BadRequestException('Password must be at least 8 characters');
    }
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

  async me(userId: string): Promise<AuthUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return this.toAuthUser(user);
  }

  logout() {
    return { ok: true };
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
  }): AuthUser {
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      name: user.name,
      role: user.role as UserRole,
    };
  }
}
