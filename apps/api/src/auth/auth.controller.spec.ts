import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import type { ExecutionContext } from '@nestjs/common';

jest.mock('./jwt.service', () => ({
  JwtService: class JwtService {},
}));

jest.mock('./google-id-token.verifier', () => ({
  GoogleIdTokenVerifier: class GoogleIdTokenVerifier {},
}));

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import {
  JwtAuthGuard,
  type AuthenticatedRequest,
} from './guards/jwt-auth.guard';
import { JwtService } from './jwt.service';

describe('AuthController email change', () => {
  const auth = {
    requestEmailChange: jest.fn(),
    verifyEmailChange: jest.fn(),
  };
  const jwt = {
    verify: jest.fn(),
  };

  let controller: AuthController;
  let guard: JwtAuthGuard;

  const authenticatedReq = {
    user: { sub: 'user-1' },
  } as AuthenticatedRequest;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: JwtService, useValue: jwt },
        JwtAuthGuard,
      ],
    }).compile();

    controller = module.get(AuthController);
    guard = module.get(JwtAuthGuard);
  });

  function contextWithAuth(authorization?: string): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: authorization ? { authorization } : {},
        }),
      }),
    } as ExecutionContext;
  }

  it('requests an email-change OTP for the authenticated user', async () => {
    auth.requestEmailChange.mockResolvedValue({
      challengeId: 'chal-email',
      channel: 'email',
      purpose: 'email_change',
      expiresAt: new Date().toISOString(),
    });

    await expect(
      controller.requestEmailChange(authenticatedReq, {
        email: 'new@example.com',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        challengeId: 'chal-email',
        purpose: 'email_change',
      }),
    );

    expect(auth.requestEmailChange).toHaveBeenCalledWith(
      'user-1',
      'new@example.com',
    );
  });

  it('verifies an email change for the authenticated user', async () => {
    auth.verifyEmailChange.mockResolvedValue({
      id: 'user-1',
      email: 'new@example.com',
      phone: null,
      name: null,
      role: 'USER',
      hasPassword: true,
      twoFactorEnabled: false,
    });

    await expect(
      controller.verifyEmailChange(authenticatedReq, {
        challengeId: 'chal-email',
        code: '123456',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'user-1',
        email: 'new@example.com',
      }),
    );

    expect(auth.verifyEmailChange).toHaveBeenCalledWith(
      'user-1',
      'chal-email',
      '123456',
    );
  });

  it('protects email-change endpoints with JwtAuthGuard', () => {
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        AuthController.prototype.requestEmailChange,
      ),
    ).toEqual([JwtAuthGuard]);
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        AuthController.prototype.verifyEmailChange,
      ),
    ).toEqual([JwtAuthGuard]);
  });

  it('returns 401 for unauthenticated email-change access', async () => {
    await expect(guard.canActivate(contextWithAuth())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(auth.requestEmailChange).not.toHaveBeenCalled();
    expect(auth.verifyEmailChange).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['whitespace', '   '],
    ['number', 123],
    ['object', { value: 'new@example.com' }],
    ['array', ['new@example.com']],
  ])('rejects a %s email on request', async (_label, email) => {
    expect(() =>
      controller.requestEmailChange(authenticatedReq, {
        email,
      } as never),
    ).toThrow(BadRequestException);
    expect(auth.requestEmailChange).not.toHaveBeenCalled();
  });

  it('accepts a valid email string and ignores body userId', async () => {
    auth.requestEmailChange.mockResolvedValue({
      challengeId: 'chal-email',
      channel: 'email',
      purpose: 'email_change',
      expiresAt: new Date().toISOString(),
    });

    await controller.requestEmailChange(authenticatedReq, {
      email: 'new@example.com',
      userId: 'attacker',
    } as never);

    expect(auth.requestEmailChange).toHaveBeenCalledWith(
      'user-1',
      'new@example.com',
    );
  });

  it.each([
    ['missing challengeId', { code: '123456' }],
    ['missing code', { challengeId: 'chal-email' }],
    ['empty challengeId', { challengeId: '', code: '123456' }],
    ['empty code', { challengeId: 'chal-email', code: '' }],
    ['whitespace challengeId', { challengeId: '   ', code: '123456' }],
    ['whitespace code', { challengeId: 'chal-email', code: '   ' }],
    ['numeric challengeId', { challengeId: 1, code: '123456' }],
    ['numeric code', { challengeId: 'chal-email', code: 123456 }],
    [
      'object challengeId',
      { challengeId: { id: 'chal-email' }, code: '123456' },
    ],
    ['object code', { challengeId: 'chal-email', code: { value: '123456' } }],
    ['array challengeId', { challengeId: ['chal-email'], code: '123456' }],
    ['array code', { challengeId: 'chal-email', code: ['123456'] }],
  ])('rejects %s on verify', async (_label, body) => {
    expect(() =>
      controller.verifyEmailChange(authenticatedReq, body as never),
    ).toThrow(BadRequestException);
    expect(auth.verifyEmailChange).not.toHaveBeenCalled();
  });

  it('accepts valid verify strings and ignores body userId', async () => {
    auth.verifyEmailChange.mockResolvedValue({
      id: 'user-1',
      email: 'new@example.com',
      phone: null,
      name: null,
      role: 'USER',
      hasPassword: true,
      twoFactorEnabled: false,
    });

    await controller.verifyEmailChange(authenticatedReq, {
      challengeId: 'chal-email',
      code: '123456',
      userId: 'attacker',
    } as never);

    expect(auth.verifyEmailChange).toHaveBeenCalledWith(
      'user-1',
      'chal-email',
      '123456',
    );
  });
});
