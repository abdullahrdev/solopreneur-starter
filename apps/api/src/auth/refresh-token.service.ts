import { randomUUID } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UserRole } from '@starter/shared';
import type { Env } from '../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from './jwt.service';
import { generateRefreshToken, hashRefreshToken } from './refresh-token.hash';

export type SessionUser = {
  id: string;
  email: string | null;
  phone: string | null;
  role: string;
};

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};

@Injectable()
export class RefreshTokenService {
  private readonly refreshTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService<Env, true>,
  ) {
    this.refreshTtlSeconds = config.get('JWT_REFRESH_TTL_SECONDS', {
      infer: true,
    });
  }

  async issueTokenPair(user: SessionUser): Promise<TokenPair> {
    const accessToken = await this.signAccess(user);
    const familyId = randomUUID();
    const refreshToken = await this.createRefreshRow(user.id, familyId);
    return { accessToken, refreshToken };
  }

  async rotate(refreshToken: string): Promise<TokenPair & { userId: string }> {
    const tokenHash = hashRefreshToken(refreshToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existing) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (existing.replacedBy) {
      await this.revokeFamily(existing.familyId);
      throw new UnauthorizedException('Refresh token reuse detected');
    }

    if (existing.revokedAt || existing.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = existing.user;
    const accessToken = await this.signAccess(user);
    const nextPlain = generateRefreshToken();
    const nextHash = hashRefreshToken(nextPlain);
    const expiresAt = new Date(Date.now() + this.refreshTtlSeconds * 1000);

    const created = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: nextHash,
        familyId: existing.familyId,
        expiresAt,
      },
    });

    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: {
        revokedAt: new Date(),
        replacedBy: created.id,
      },
    });

    return {
      accessToken,
      refreshToken: nextPlain,
      userId: user.id,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken?.trim()) {
      return;
    }
    const tokenHash = hashRefreshToken(refreshToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
    });
    if (!existing || existing.revokedAt) {
      return;
    }
    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
  }

  async revokeFamily(familyId: string): Promise<number> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  async revokeAllForUser(userId: string): Promise<number> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  private async createRefreshRow(
    userId: string,
    familyId: string,
  ): Promise<string> {
    const plain = generateRefreshToken();
    const tokenHash = hashRefreshToken(plain);
    const expiresAt = new Date(Date.now() + this.refreshTtlSeconds * 1000);
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        familyId,
        expiresAt,
      },
    });
    return plain;
  }

  private signAccess(user: SessionUser) {
    return this.jwt.sign({
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role as UserRole,
      purpose: 'access',
    });
  }
}
