import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

jest.mock('./jwt.service', () => ({
  JwtService: class JwtService {},
}));

import { JwtService } from './jwt.service';
import { hashRefreshToken } from './refresh-token.hash';
import { RefreshTokenService } from './refresh-token.service';

describe('RefreshTokenService', () => {
  const prisma = {
    refreshToken: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const jwt = {
    sign: jest.fn(),
  };

  const config = {
    get: jest.fn((key: string) => {
      if (key === 'JWT_REFRESH_TTL_SECONDS') return 604800;
      return undefined;
    }),
  };

  let service: RefreshTokenService;

  const user = {
    id: 'user-1',
    email: 'a@example.com',
    phone: null as string | null,
    role: 'USER',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new RefreshTokenService(
      prisma as never,
      jwt as unknown as JwtService,
      config as unknown as ConfigService,
    );
    jwt.sign.mockResolvedValue('access-token');
  });

  describe('issueTokenPair', () => {
    it('returns access and refresh tokens and stores a hash', async () => {
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-1' });

      const pair = await service.issueTokenPair(user);

      expect(pair.accessToken).toBe('access-token');
      expect(pair.refreshToken).toEqual(expect.any(String));
      expect(pair.refreshToken.length).toBeGreaterThan(20);
      expect(prisma.refreshToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-1',
          tokenHash: hashRefreshToken(pair.refreshToken),
          familyId: expect.any(String),
          expiresAt: expect.any(Date),
        }),
      });
      expect(jwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: 'user-1',
          purpose: 'access',
        }),
      );
    });
  });

  describe('rotate', () => {
    it('rotates a valid refresh token', async () => {
      const oldPlain = 'old-refresh-token';
      const oldHash = hashRefreshToken(oldPlain);
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-old',
        userId: 'user-1',
        tokenHash: oldHash,
        familyId: 'family-1',
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        replacedBy: null,
        user,
      });
      prisma.refreshToken.create.mockResolvedValue({ id: 'rt-new' });
      prisma.refreshToken.update.mockResolvedValue({});

      const pair = await service.rotate(oldPlain);

      expect(pair.accessToken).toBe('access-token');
      expect(pair.refreshToken).toEqual(expect.any(String));
      expect(pair.userId).toBe('user-1');
      expect(prisma.refreshToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-1',
          familyId: 'family-1',
          tokenHash: hashRefreshToken(pair.refreshToken),
        }),
      });
      expect(prisma.refreshToken.update).toHaveBeenCalledWith({
        where: { id: 'rt-old' },
        data: {
          revokedAt: expect.any(Date),
          replacedBy: 'rt-new',
        },
      });
    });

    it('revokes the family when a rotated token is reused', async () => {
      const reused = 'reused-refresh';
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-old',
        userId: 'user-1',
        tokenHash: hashRefreshToken(reused),
        familyId: 'family-1',
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(),
        replacedBy: 'rt-new',
        user,
      });
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

      await expect(service.rotate(reused)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { familyId: 'family-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('rejects missing tokens', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.rotate('missing')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects expired tokens', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-old',
        userId: 'user-1',
        tokenHash: hashRefreshToken('expired'),
        familyId: 'family-1',
        expiresAt: new Date(Date.now() - 1000),
        revokedAt: null,
        replacedBy: null,
        user,
      });
      await expect(service.rotate('expired')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('logout', () => {
    it('revokes an active refresh token', async () => {
      const plain = 'logout-token';
      prisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-1',
        revokedAt: null,
      });
      prisma.refreshToken.update.mockResolvedValue({});

      await service.logout(plain);

      expect(prisma.refreshToken.update).toHaveBeenCalledWith({
        where: { id: 'rt-1' },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('is idempotent when token is missing', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.logout('missing')).resolves.toBeUndefined();
      expect(prisma.refreshToken.update).not.toHaveBeenCalled();
    });
  });

  describe('revokeAllForUser', () => {
    it('revokes all active tokens for a user', async () => {
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 3 });
      const count = await service.revokeAllForUser('user-1');
      expect(count).toBe(3);
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });
  });
});
