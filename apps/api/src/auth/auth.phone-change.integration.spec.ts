import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { hashOtp } from './otp/otp-hash';
import { OtpService } from './otp/otp.service';
import type { EmailOtpChannel } from './otp/channels/email.channel';
import type { TwilioWhatsAppOtpChannel } from './otp/channels/twilio-whatsapp.channel';
import type { Env } from '../config/env.schema';
import type { PrismaService } from '../prisma/prisma.service';
import type { JwtService } from './jwt.service';
import type { RefreshTokenService } from './refresh-token.service';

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
  oauthAccounts: { provider: string }[];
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
  return new Map(
    [...users.entries()].map(([id, user]) => [
      id,
      { ...user, oauthAccounts: [...user.oauthAccounts] },
    ]),
  );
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

describe('Phone change integration', () => {
  const users = new Map<string, UserRow>();
  const challenges = new Map<string, ChallengeRow>();
  let challengeSeq = 0;
  let failPhoneUpdate = false;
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
        async ({
          where,
        }: {
          where: { id?: string; email?: string; phone?: string };
        }) => {
          if (where.id) return users.get(where.id) ?? null;
          if (where.email) {
            return (
              [...users.values()].find((user) => user.email === where.email) ??
              null
            );
          }
          if (where.phone) {
            return (
              [...users.values()].find((user) => user.phone === where.phone) ??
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
          data: { phone?: string };
        }) => {
          if (failPhoneUpdate) {
            throw new Error('update failed');
          }
          const user = users.get(where.id);
          if (!user) throw new Error('User not found');
          if (data.phone) {
            const owner = [...users.values()].find(
              (row) => row.phone === data.phone && row.id !== user.id,
            );
            if (owner) {
              throw { code: 'P2002' };
            }
            user.phone = data.phone;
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
  let lastCode = '';

  const user1: UserRow = {
    id: 'user-1',
    email: 'a@example.com',
    phone: null,
    name: null,
    role: 'USER',
    passwordHash: 'hash',
    twoFactorEnabled: false,
    oauthAccounts: [],
  };
  const user2: UserRow = {
    id: 'user-2',
    email: 'b@example.com',
    phone: null,
    name: null,
    role: 'USER',
    passwordHash: 'hash',
    twoFactorEnabled: false,
    oauthAccounts: [],
  };
  const passwordlessUser: UserRow = {
    id: 'user-reauth',
    email: 'otp@example.com',
    phone: '+923001111111',
    name: null,
    role: 'USER',
    passwordHash: null,
    twoFactorEnabled: false,
    oauthAccounts: [],
  };

  beforeEach(() => {
    users.clear();
    challenges.clear();
    challengeSeq = 0;
    failPhoneUpdate = false;
    queue = Promise.resolve();
    lastCode = '';
    users.set(user1.id, { ...user1, oauthAccounts: [] });
    users.set(user2.id, { ...user2, oauthAccounts: [] });
    users.set(passwordlessUser.id, {
      ...passwordlessUser,
      oauthAccounts: [],
    });
    jest.clearAllMocks();
    prisma.oAuthAccount.findFirst.mockResolvedValue(null);

    const captureCode = async (_destination: string, code: string) => {
      lastCode = code;
    };
    email.send.mockImplementation(captureCode);
    whatsapp.send.mockImplementation(captureCode);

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
  });

  async function requestAddPhone(phone = '+923001234567') {
    return auth.requestPhoneChange('user-1', phone);
  }

  it('does not update the phone for a wrong OTP', async () => {
    const requested = await requestAddPhone();

    await expect(
      auth.verifyPhoneChange('user-1', requested.challengeId, '000000'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.phone).toBeNull();
    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
  });

  it('does not update the phone for an expired OTP', async () => {
    const requested = await requestAddPhone();
    const challenge = challenges.get(requested.challengeId);
    if (challenge) {
      challenge.expiresAt = new Date(Date.now() - 1000);
    }

    await expect(
      auth.verifyPhoneChange('user-1', requested.challengeId, lastCode),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.phone).toBeNull();
  });

  it('does not allow a phone-change OTP to be reused', async () => {
    const requested = await requestAddPhone();
    await auth.verifyPhoneChange('user-1', requested.challengeId, lastCode);

    jwt.verify.mockResolvedValue({
      sub: 'user-1',
      purpose: 'phone_change_reauth',
    });

    await expect(
      auth.verifyPhoneChange(
        'user-1',
        requested.challengeId,
        lastCode,
        'phone-reauth-token',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(users.get('user-1')?.phone).toBe('+923001234567');
  });

  it('does not update the phone after maximum OTP attempts', async () => {
    const requested = await requestAddPhone();
    const challenge = challenges.get(requested.challengeId);
    if (challenge) {
      challenge.attempts = 5;
    }

    await expect(
      auth.verifyPhoneChange('user-1', requested.challengeId, lastCode),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.phone).toBeNull();
    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
  });

  it("rejects another user's phone-change OTP and leaves both phones unchanged", async () => {
    const requested = await requestAddPhone();

    await expect(
      auth.verifyPhoneChange('user-2', requested.challengeId, lastCode),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')?.phone).toBeNull();
    expect(users.get('user-2')?.phone).toBeNull();
    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
  });

  it('does not consume a phone-change challenge for another user', async () => {
    const requested = await requestAddPhone();

    await expect(
      otp.consumeBoundChallenge(
        'user-2',
        requested.challengeId,
        'phone_change',
        'whatsapp',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
    expect(users.get('user-1')?.phone).toBeNull();
  });

  it('allows only one concurrent phone-change verification to succeed', async () => {
    const requested = await requestAddPhone();

    const results = await Promise.allSettled([
      auth.verifyPhoneChange('user-1', requested.challengeId, lastCode),
      auth.verifyPhoneChange('user-1', requested.challengeId, lastCode),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(users.get('user-1')?.phone).toBe('+923001234567');
  });

  it('rolls back OTP consumption when the phone update fails', async () => {
    const requested = await requestAddPhone();
    failPhoneUpdate = true;

    await expect(
      auth.verifyPhoneChange('user-1', requested.challengeId, lastCode),
    ).rejects.toThrow('update failed');

    expect(users.get('user-1')?.phone).toBeNull();
    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
    expect(challenges.get(requested.challengeId)?.codeHash).toBe(
      hashOtp(lastCode),
    );
  });

  it('does not allow public OTP verification of phone re-auth to create a user or issue a session', async () => {
    const requested = await auth.requestPhoneReauthOtp('user-reauth');

    await expect(
      controller.verifyOtp({ headers: {} } as never, {
        challengeId: requested.challengeId,
        code: lastCode,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.size).toBe(3);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(refreshTokens.issueTokenPair).not.toHaveBeenCalled();
    expect(users.get('user-reauth')?.phone).toBe('+923001111111');
    expect(challenges.get(requested.challengeId)?.consumedAt).toBeNull();
  });
});
