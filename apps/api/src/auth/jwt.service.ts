import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import type { UserRole } from '@starter/shared';
import type { Env } from '../config/env.schema';

export type JwtPurpose =
  | 'access'
  | 'password_reset'
  | 'mfa_pending'
  | 'password_change';

export interface AuthJwtPayload extends JWTPayload {
  sub: string;
  email?: string | null;
  phone?: string | null;
  role?: UserRole;
  purpose?: JwtPurpose;
}

@Injectable()
export class JwtService {
  private readonly secret: Uint8Array;

  constructor(config: ConfigService<Env, true>) {
    const jwtSecret = config.get('JWT_SECRET', { infer: true });
    this.secret = new TextEncoder().encode(jwtSecret);
  }

  async sign(payload: {
    sub: string;
    email?: string | null;
    phone?: string | null;
    role?: UserRole;
    purpose?: JwtPurpose;
    expiresIn?: string;
  }): Promise<string> {
    return new SignJWT({
      email: payload.email ?? null,
      phone: payload.phone ?? null,
      role: payload.role ?? 'USER',
      purpose: payload.purpose ?? 'access',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(payload.sub)
      .setIssuedAt()
      .setExpirationTime(payload.expiresIn ?? '7d')
      .sign(this.secret);
  }

  async verify(token: string): Promise<AuthJwtPayload> {
    const { payload } = await jwtVerify(token, this.secret);
    if (!payload.sub) {
      throw new Error('Invalid token: missing subject');
    }
    return payload as AuthJwtPayload;
  }
}
