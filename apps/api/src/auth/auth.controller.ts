import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
} from '@nestjs/common';
import type { OtpRequestPayload, OtpVerifyPayload } from '@starter/shared';
import { OTP_CHANNEL_IDS } from '@starter/shared';
import { OtpService } from './otp/otp.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly otp: OtpService) {}

  @Get('otp/channels')
  listChannels() {
    return { channels: this.otp.listChannels() };
  }

  @Post('otp/request')
  requestOtp(@Body() body: OtpRequestPayload) {
    if (!body?.channel || !OTP_CHANNEL_IDS.includes(body.channel)) {
      throw new BadRequestException('Invalid OTP channel');
    }
    return this.otp.requestOtp(body.channel, body.destination);
  }

  @Post('otp/verify')
  verifyOtp(@Body() body: OtpVerifyPayload) {
    if (!body?.challengeId || !body?.code) {
      throw new BadRequestException('challengeId and code are required');
    }
    return this.otp.verifyOtp(body.challengeId, body.code);
  }
}
