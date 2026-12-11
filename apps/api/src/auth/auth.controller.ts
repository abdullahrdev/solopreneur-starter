import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  OAuthExchangePayload,
  OtpRequestPayload,
  OtpVerifyPayload,
  PasswordChangePayload,
  PasswordChangeWithOtpPayload,
  PasswordLoginPayload,
  PasswordResetPayload,
  PasswordSetPayload,
  RefreshTokenPayload,
  TwoFactorUpdatePayload,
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
    return this.auth.verifyOtp(
      body.challengeId,
      body.code,
      body.mfaToken,
      body.password,
    );
  }

  @Post('oauth/exchange')
  exchangeOAuth(@Body() body: OAuthExchangePayload) {
    if (!body?.provider || !OAUTH_PROVIDER_IDS.includes(body.provider)) {
      throw new BadRequestException('Invalid OAuth provider');
    }
    return this.auth.exchangeOAuth(body);
  }

  @Post('password/login')
  loginWithPassword(@Body() body: PasswordLoginPayload) {
    if (!body?.destination || !body?.password) {
      throw new BadRequestException('destination and password are required');
    }
    return this.auth.loginWithPassword(body.destination, body.password);
  }

  @Post('password/set')
  @UseGuards(JwtAuthGuard)
  setPassword(
    @Req() req: AuthenticatedRequest,
    @Body() body: PasswordSetPayload,
  ) {
    if (!body?.password) {
      throw new BadRequestException('password is required');
    }
    return this.auth.setPassword(req.user.sub, body.password);
  }

  @Post('password/change')
  @UseGuards(JwtAuthGuard)
  changePassword(
    @Req() req: AuthenticatedRequest,
    @Body() body: PasswordChangePayload,
  ) {
    if (!body?.currentPassword || !body?.newPassword) {
      throw new BadRequestException(
        'currentPassword and newPassword are required',
      );
    }
    return this.auth.changePassword(
      req.user.sub,
      body.currentPassword,
      body.newPassword,
    );
  }

  @Post('password/change-with-otp')
  changePasswordWithOtp(@Body() body: PasswordChangeWithOtpPayload) {
    if (!body?.passwordChangeToken || !body?.password) {
      throw new BadRequestException(
        'passwordChangeToken and password are required',
      );
    }
    return this.auth.changePasswordWithOtp(
      body.passwordChangeToken,
      body.password,
    );
  }

  @Post('password/reset')
  resetPassword(@Body() body: PasswordResetPayload) {
    if (!body?.resetToken || !body?.password) {
      throw new BadRequestException('resetToken and password are required');
    }
    return this.auth.resetPassword(body.resetToken, body.password);
  }

  @Patch('me/two-factor')
  @UseGuards(JwtAuthGuard)
  updateTwoFactor(
    @Req() req: AuthenticatedRequest,
    @Body() body: TwoFactorUpdatePayload,
  ) {
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('enabled boolean is required');
    }
    return this.auth.updateTwoFactor(req.user.sub, body.enabled);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@Req() req: AuthenticatedRequest) {
    return this.auth.me(req.user.sub);
  }

  @Post('refresh')
  refresh(@Body() body: RefreshTokenPayload) {
    if (!body?.refreshToken) {
      throw new BadRequestException('refreshToken is required');
    }
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: RefreshTokenPayload) {
    await this.auth.logout(body?.refreshToken);
  }
}
