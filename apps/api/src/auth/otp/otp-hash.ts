import { createHash } from 'node:crypto';

export function hashOtp(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}
