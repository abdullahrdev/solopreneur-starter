import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  OAuthExchangePayload,
  OtpRequestPayload,
  OtpVerifyPayload,
  PasswordResetPayload,
} from '@starter/shared';
import {
  OAUTH_PROVIDER_IDS,
  OTP_CHANNEL_IDS,
  OTP_PURPOSES,
} from '@starter/shared';
import { AuthService } from './auth.service';
import {
  JwtAuthGuard,
  type AuthenticatedRequest,
} from './guards/jwt-auth.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('otp/channels')
  listChannels() {
    return { channels: this.auth.listOtpChannels() };
  }

  @Post('otp/request')
  requestOtp(@Body() body: OtpRequestPayload) {
    if (!body?.channel || !OTP_CHANNEL_IDS.includes(body.channel)) {
      throw new BadRequestException('Invalid OTP channel');
    }
    const purpose = body.purpose ?? 'signin';
    if (!OTP_PURPOSES.includes(purpose)) {
      throw new BadRequestException('Invalid OTP purpose');
    }
    return this.auth.requestOtp(body.channel, body.destination, purpose);
  }

  @Post('otp/verify')
  verifyOtp(@Body() body: OtpVerifyPayload) {
    if (!body?.challengeId || !body?.code) {
      throw new BadRequestException('challengeId and code are required');
    }
    return this.auth.verifyOtp(body.challengeId, body.code);
  }

  @Post('oauth/exchange')
  exchangeOAuth(@Body() body: OAuthExchangePayload) {
    if (!body?.provider || !OAUTH_PROVIDER_IDS.includes(body.provider)) {
      throw new BadRequestException('Invalid OAuth provider');
    }
    return this.auth.exchangeOAuth(body);
  }

  @Post('password/reset')
  resetPassword(@Body() body: PasswordResetPayload) {
    if (!body?.resetToken || !body?.password) {
      throw new BadRequestException('resetToken and password are required');
    }
    return this.auth.resetPassword(body.resetToken, body.password);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@Req() req: AuthenticatedRequest) {
    return this.auth.me(req.user!.sub);
  }

  @Post('logout')
  @HttpCode(204)
  logout() {
    this.auth.logout();
  }
}
