import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { hashOtp } from './otp/otp-hash';
import { OtpService } from './otp/otp.service';
import type { EmailOtpChannel } from './otp/channels/email.channel';
import type { TwilioWhatsAppOtpChannel } from './otp/channels/twilio-whatsapp.channel';
import type { Env } from '../config/env.schema';
import type { PrismaService } from '../prisma/prisma.service';
import type { JwtService } from './jwt.service';
import type { RefreshTokenService } from './refresh-token.service';
import type { ExecutionContext } from '@nestjs/common';

jest.mock('./jwt.service', () => ({
  JwtService: class JwtService {},
}));

jest.mock('./refresh-token.service', () => ({
  RefreshTokenService: class RefreshTokenService {},
}));

jest.mock('./google-id-token.verifier', () => ({
  GoogleIdTokenVerifier: class GoogleIdTokenVerifier {},
}));

type UserRow = {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  role: string;
  passwordHash: string | null;
  twoFactorEnabled: boolean;
};

type ChallengeRow = {
  id: string;
  destination: string;
  channel: string;
  purpose: string;
  codeHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  attempts: number;
  createdAt: Date;
  userId: string | null;
};

function cloneUsers(users: Map<string, UserRow>) {
  return new Map([...users.entries()].map(([id, user]) => [id, { ...user }]));
}

function cloneChallenges(challenges: Map<string, ChallengeRow>) {
  return new Map(
    [...challenges.entries()].map(([id, challenge]) => [
      id,
      {
        ...challenge,
        expiresAt: new Date(challenge.expiresAt),
        consumedAt: challenge.consumedAt
          ? new Date(challenge.consumedAt)
          : null,
        createdAt: new Date(challenge.createdAt),
      },
    ]),
  );
}

describe('Email change integration', () => {
  const users = new Map<string, UserRow>();
  const challenges = new Map<string, ChallengeRow>();
  let challengeSeq = 0;
  let failEmailUpdate = false;
  let queue = Promise.resolve();

  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const prisma = {
    user: {
      findUnique: jest.fn(
        async ({ where }: { where: { id?: string; email?: string } }) => {
          if (where.id) return users.get(where.id) ?? null;
          if (where.email) {
            return (
              [...users.values()].find((user) => user.email === where.email) ??
              null
            );
          }
          return null;
        },
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: { email?: string };
        }) => {
          if (failEmailUpdate) {
            throw new Error('update failed');
          }
          const user = users.get(where.id);
          if (!user) throw new Error('User not found');
          if (data.email) {
            const owner = [...users.values()].find(
              (row) => row.email === data.email && row.id !== user.id,
            );
            if (owner) {
              throw { code: 'P2002' };
            }
            user.email = data.email;
          }
          return { ...user };
        },
      ),
      create: jest.fn(),
    },
    oAuthAccount: {
      findFirst: jest.fn(),
    },
    otpChallenge: {
      create: jest.fn(
        async ({
          data,
        }: {
          data: Omit<
            ChallengeRow,
            'id' | 'consumedAt' | 'attempts' | 'createdAt'
          >;
        }) => {
          challengeSeq += 1;
          const challenge: ChallengeRow = {
            id: `chal-${challengeSeq}`,
            destination: data.destination,
            channel: data.channel,
            purpose: data.purpose,
            codeHash: data.codeHash,
            expiresAt: data.expiresAt,
            consumedAt: null,
            attempts: 0,
            createdAt: new Date(),
            userId: data.userId ?? null,
          };
          challenges.set(challenge.id, challenge);
          return { ...challenge };
        },
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const challenge = challenges.get(where.id);
        return challenge ? { ...challenge } : null;
      }),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: { attempts?: { increment: number }; consumedAt?: Date };
        }) => {
          const challenge = challenges.get(where.id);
          if (!challenge) throw new Error('Challenge not found');
          if (data.attempts?.increment) {
            challenge.attempts += data.attempts.increment;
          }
          if (data.consumedAt) {
            challenge.consumedAt = data.consumedAt;
          }
          return { ...challenge };
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: {
            id: string;
            userId: string;
            purpose: string;
            channel: string;
            consumedAt: null;
            expiresAt: { gt: Date };
          };
          data: { consumedAt: Date; attempts: { increment: number } };
        }) => {
          const challenge = challenges.get(where.id);
          if (
            !challenge ||
            challenge.userId !== where.userId ||
            challenge.purpose !== where.purpose ||
            challenge.channel !== where.channel ||
            challenge.consumedAt !== null ||
            challenge.expiresAt.getTime() <= where.expiresAt.gt.getTime()
          ) {
            return { count: 0 };
          }
          challenge.consumedAt = data.consumedAt;
          challenge.attempts += data.attempts.increment;
          return { count: 1 };
        },
      ),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      serialized(async () => {
        const userSnap = cloneUsers(users);
        const challengeSnap = cloneChallenges(challenges);
        try {
          return await fn(prisma);
        } catch (error) {
          users.clear();
          for (const [id, user] of userSnap) users.set(id, user);
          challenges.clear();
          for (const [id, challenge] of challengeSnap) {
            challenges.set(id, challenge);
          }
          throw error;
        }
      }),
    ),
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
  const jwt = {
    sign: jest.fn(),
    verify: jest.fn(),
  };
  const refreshTokens = {
    issueTokenPair: jest.fn(),
  };

  const googleTokens = {
    verify: jest.fn(),
  };

  let otp: OtpService;
  let auth: AuthService;
  let controller: AuthController;
  let guard: JwtAuthGuard;
  let lastCode = '';

  const user1: UserRow = {
    id: 'user-1',
    email: 'a@example.com',
    phone: null,
    name: null,
    role: 'USER',
    passwordHash: 'hash',
    twoFactorEnabled: false,
  };
  const user2: UserRow = {
    id: 'user-2',
    email: 'b@example.com',
    phone: null,
    name: null,
    role: 'USER',
    passwordHash: 'hash',
    twoFactorEnabled: false,
  };

  beforeEach(() => {
    users.clear();
    challenges.clear();
    challengeSeq = 0;
    failEmailUpdate = false;
    queue = Promise.resolve();
    lastCode = '';
    users.set(user1.id, { ...user1 });
    users.set(user2.id, { ...user2 });
    jest.clearAllMocks();
    prisma.oAuthAccount.findFirst.mockResolvedValue(null);

    email.send.mockImplementation(
      async (_destination: string, code: string) => {
        lastCode = code;
      },
    );

    otp = new OtpService(
      prisma as unknown as PrismaService,
      config as unknown as ConfigService<Env, true>,
      email as unknown as EmailOtpChannel,
      whatsapp as unknown as TwilioWhatsAppOtpChannel,
    );
    auth = new AuthService(
      prisma as unknown as PrismaService,
      jwt as unknown as JwtService,
      otp,
      refreshTokens as unknown as RefreshTokenService,
      config as unknown as ConfigService<Env, true>,
      googleTokens as never,
      { sendPhoneChangedNotice: jest.fn() } as never,
    );
    controller = new AuthController(auth);
    guard = new JwtAuthGuard(jwt as unknown as JwtService);
  });

  async function requestChange(emailAddress = 'new@example.com') {
    return auth.requestEmailChange('user-1', emailAddress);
  }

  it('lets an authenticated user request an OTP for a new email', async () => {
    const result = await requestChange(' New@Example.com ');

    expect(result).toEqual(
      expect.objectContaining({
        channel: 'email',
        purpose: 'email_change',
      }),
    );
    expect(challenges.get(result.challengeId)?.userId).toBe('user-1');
    expect(challenges.get(result.challengeId)?.destination).toBe(
      'new@example.com',
    );
  });

  it('delivers the OTP to the new email', async () => {
    await requestChange();

    expect(email.send).toHaveBeenCalledWith(
      'new@example.com',
      expect.stringMatching(/^\d{6}$/),
    );
    expect(lastCode).toMatch(/^\d{6}$/);
  });

  it('updates the existing user email with a correct OTP and keeps the same user id', async () => {
    const requested = await requestChange();
    const updated = await auth.verifyEmailChange(
      'user-1',
      requested.challengeId,
      lastCode,
    );

    expect(updated.id).toBe('user-1');
    expect(updated.email).toBe('new@example.com');
    expect(users.get('user-1')?.email).toBe('new@example.com');
    expect(users.get('user-1')?.id).toBe('user-1');
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
  });

  it('keeps the existing session valid after email change', async () => {
    const requested = await requestChange();
    await auth.verifyEmailChange('user-1', requested.challengeId, lastCode);

    jwt.verify.mockResolvedValue({ sub: 'user-1', purpose: 'access' });
    const request = { headers: { authorization: 'Bearer existing-token' } };
    await expect(
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => request }),
      } as ExecutionContext),
    ).resolves.toBe(true);

    await expect(auth.me('user-1')).resolves.toEqual(
      expect.objectContaining({
        id: 'user-1',
        email: 'new@example.com',
      }),
    );
    expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
  });

  it('does not update the email for a wrong OTP', async () => {
    const requested = await requestChange();

    await expect(
      auth.verifyEmailChange('user-1', requested.challengeId, '000000'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.email).toBe('a@example.com');
    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
  });

  it('does not update the email for an expired OTP', async () => {
    const requested = await requestChange();
    const challenge = challenges.get(requested.challengeId);
    if (challenge) {
      challenge.expiresAt = new Date(Date.now() - 1000);
    }

    await expect(
      auth.verifyEmailChange('user-1', requested.challengeId, lastCode),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.email).toBe('a@example.com');
  });

  it('rejects a duplicate email', async () => {
    await expect(
      auth.requestEmailChange('user-1', 'b@example.com'),
    ).rejects.toBeInstanceOf(ConflictException);

    const requested = await requestChange();
    users.set('user-2', { ...user2, email: 'new@example.com' });

    await expect(
      auth.verifyEmailChange('user-1', requested.challengeId, lastCode),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(users.get('user-1')?.email).toBe('a@example.com');
  });

  it("rejects another user's OTP", async () => {
    const requested = await requestChange();

    await expect(
      auth.verifyEmailChange('user-2', requested.challengeId, lastCode),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.email).toBe('a@example.com');
    expect(users.get('user-2')?.email).toBe('b@example.com');
  });

  it('does not allow an OTP to be reused', async () => {
    const requested = await requestChange();
    await auth.verifyEmailChange('user-1', requested.challengeId, lastCode);

    await expect(
      auth.verifyEmailChange('user-1', requested.challengeId, lastCode),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(users.get('user-1')?.email).toBe('new@example.com');
  });

  it('allows only one concurrent verification to succeed', async () => {
    const requested = await requestChange();

    const results = await Promise.allSettled([
      auth.verifyEmailChange('user-1', requested.challengeId, lastCode),
      auth.verifyEmailChange('user-1', requested.challengeId, lastCode),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(users.get('user-1')?.email).toBe('new@example.com');
  });

  it('does not allow public OTP endpoints to perform email changes', async () => {
    await expect(
      controller.requestOtp({
        channel: 'email',
        destination: 'new@example.com',
        purpose: 'email_change',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const requested = await requestChange();
    await expect(
      controller.verifyOtp({ headers: {} } as never, {
        challengeId: requested.challengeId,
        code: lastCode,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.email).toBe('a@example.com');
    expect(users.size).toBe(2);
  });

  it('returns 401 for unauthenticated email-change requests', async () => {
    await expect(
      guard.canActivate({
        switchToHttp: () => ({
          getRequest: () => ({ headers: {} }),
        }),
      } as ExecutionContext),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rolls back OTP consumption when the email update fails', async () => {
    const requested = await requestChange();
    failEmailUpdate = true;

    await expect(
      auth.verifyEmailChange('user-1', requested.challengeId, lastCode),
    ).rejects.toThrow('update failed');

    expect(users.get('user-1')?.email).toBe('a@example.com');
    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
    expect(challenges.get(requested.challengeId)?.codeHash).toBe(
      hashOtp(lastCode),
    );
  });
});
