import type { OtpChannelId } from '@starter/shared';

export interface OtpChannel {
  readonly id: OtpChannelId;
  send(destination: string, code: string): Promise<void>;
}
