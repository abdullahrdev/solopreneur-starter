import { UnauthorizedException } from '@nestjs/common';

jest.mock('jose', () => ({
  createRemoteJWKSet: jest.fn(() => 'jwks'),
  jwtVerify: jest.fn(),
}));

import { jwtVerify } from 'jose';
import {
  GoogleIdTokenVerifier,
  verifyGoogleIdToken,
} from './google-id-token.verifier';

const jwtVerifyMock = jwtVerify as jest.MockedFunction<typeof jwtVerify>;

describe('verifyGoogleIdToken', () => {
  const key = {} as CryptoKey;

  beforeEach(() => {
    jwtVerifyMock.mockReset();
  });

  it('asks jose to enforce the Google issuer and our client id', async () => {
    jwtVerifyMock.mockResolvedValue({
      payload: {
        sub: 'google-sub-1',
        email: 'Person@Example.com',
        email_verified: true,
        name: 'Person',
      },
      protectedHeader: { alg: 'RS256' },
    } as never);

    await expect(
      verifyGoogleIdToken('id-token', 'client-id', key),
    ).resolves.toEqual({
      sub: 'google-sub-1',
      email: 'person@example.com',
      name: 'Person',
    });
    expect(jwtVerifyMock).toHaveBeenCalledWith('id-token', key, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: 'client-id',
    });
  });

  it('rejects an invalid signature', async () => {
    jwtVerifyMock.mockRejectedValue(new Error('signature verification failed'));
    await expect(
      verifyGoogleIdToken('id-token', 'client-id', key),
    ).rejects.toMatchObject({ message: 'Invalid Google token' });
  });

  it('rejects a token for a different audience', async () => {
    jwtVerifyMock.mockRejectedValue(new Error('unexpected "aud" claim value'));
    await expect(
      verifyGoogleIdToken('id-token', 'client-id', key),
    ).rejects.toMatchObject({ message: 'Invalid Google token' });
  });

  it('rejects an unverified email', async () => {
    jwtVerifyMock.mockResolvedValue({
      payload: {
        sub: 'google-sub-1',
        email: 'person@example.com',
        email_verified: false,
      },
      protectedHeader: { alg: 'RS256' },
    } as never);

    await expect(
      verifyGoogleIdToken('id-token', 'client-id', key),
    ).rejects.toMatchObject({ message: 'Google email is not verified' });
  });

  it('rejects a token with no email', async () => {
    jwtVerifyMock.mockResolvedValue({
      payload: {
        sub: 'google-sub-1',
        email_verified: true,
      },
      protectedHeader: { alg: 'RS256' },
    } as never);

    await expect(
      verifyGoogleIdToken('id-token', 'client-id', key),
    ).rejects.toMatchObject({ message: 'Google account has no email' });
  });

  it('rejects a token with no subject', async () => {
    jwtVerifyMock.mockResolvedValue({
      payload: {
        email: 'person@example.com',
        email_verified: true,
      },
      protectedHeader: { alg: 'RS256' },
    } as never);

    await expect(
      verifyGoogleIdToken('id-token', 'client-id', key),
    ).rejects.toMatchObject({ message: 'Invalid Google token' });
  });
});

describe('GoogleIdTokenVerifier', () => {
  beforeEach(() => {
    jwtVerifyMock.mockReset();
  });

  it('rejects verification when the Google client id is not configured', async () => {
    const verifier = new GoogleIdTokenVerifier({
      get: () => '',
    } as never);
    await expect(verifier.verify('not-a-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(jwtVerifyMock).not.toHaveBeenCalled();
  });
});
