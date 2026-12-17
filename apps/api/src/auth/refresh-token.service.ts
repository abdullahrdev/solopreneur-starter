import { randomUUID } from 'node:crypto';
import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UserRole, UserSession } from '@starter/shared';
import type { Env } from '../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from './jwt.service';
import { generateRefreshToken, hashRefreshToken } from './refresh-token.hash';

const MAX_USER_AGENT_LENGTH = 512;

export function normalizeUserAgent(value?: string | null): string | null {
  const trimmed = value?.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_USER_AGENT_LENGTH);
}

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

  async issueTokenPair(
    user: SessionUser,
    userAgent?: string | null,
  ): Promise<TokenPair> {
    const familyId = randomUUID();
    const refreshToken = await this.createRefreshRow(
      user.id,
      familyId,
      userAgent,
    );
    const accessToken = await this.signAccess(user, familyId);
    return { accessToken, refreshToken };
  }

  async rotate(
    refreshToken: string,
    userAgent?: string | null,
  ): Promise<TokenPair & { userId: string }> {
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
    const accessToken = await this.signAccess(user, existing.familyId);
    const nextPlain = generateRefreshToken();
    const nextHash = hashRefreshToken(nextPlain);
    const expiresAt = new Date(Date.now() + this.refreshTtlSeconds * 1000);
    const nextUserAgent =
      normalizeUserAgent(userAgent) ?? normalizeUserAgent(existing.userAgent);

    const created = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: nextHash,
        familyId: existing.familyId,
        expiresAt,
        userAgent: nextUserAgent,
        lastUsedAt: new Date(),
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

  async listSessionsForUser(
    userId: string,
    currentSid?: string,
  ): Promise<UserSession[]> {
    const rows = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        replacedBy: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastUsedAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
      userAgent: row.userAgent,
      current: currentSid != null && row.familyId === currentSid,
    }));
  }

  async revokeSessionForUser(
    userId: string,
    sessionId: string,
    currentSid?: string,
  ): Promise<{ revokedCurrent: boolean }> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { id: sessionId },
    });
    const active =
      !!row &&
      row.userId === userId &&
      row.revokedAt == null &&
      row.replacedBy == null &&
      row.expiresAt.getTime() > Date.now();
    if (!row || !active) {
      throw new NotFoundException('Session not found');
    }

    await this.revokeFamily(row.familyId);
    return {
      revokedCurrent: currentSid != null && row.familyId === currentSid,
    };
  }

  private async createRefreshRow(
    userId: string,
    familyId: string,
    userAgent?: string | null,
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
        userAgent: normalizeUserAgent(userAgent),
        lastUsedAt: new Date(),
      },
    });
    return plain;
  }

  private signAccess(user: SessionUser, familyId: string) {
    return this.jwt.sign({
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role as UserRole,
      purpose: 'access',
      sid: familyId,
    });
  }
}
