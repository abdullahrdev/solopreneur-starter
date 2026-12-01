import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '../jwt.service';
import type { AuthenticatedRequest } from './jwt-auth.guard';

/** Attaches user when Bearer token is present; does not fail when absent. */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return true;
    }
    try {
      const payload = await this.jwt.verify(header.slice(7));
      if (!payload.purpose || payload.purpose === 'access') {
        request.user = payload;
      }
    } catch {
      // ignore invalid optional tokens
    }
    return true;
  }
}
