import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  EmailChangeRequestPayload,
  EmailChangeVerifyPayload,
  OAuthExchangePayload,
  OtpRequestPayload,
  OtpVerifyPayload,
  PasswordChangePayload,
  PasswordChangeWithOtpPayload,
  PasswordLoginPayload,
  PasswordResetPayload,
  PasswordSetPayload,
  PhoneChangeRequestPayload,
  PhoneChangeVerifyPayload,
  PhoneReauthGooglePayload,
  PhoneReauthIdentifyPayload,
  PhoneReauthMfaPayload,
  PhoneReauthOtpVerifyPayload,
  PhoneReauthPasswordPayload,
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

function userAgentFrom(req: Request): string | undefined {
  const header = req.headers['user-agent'];
  return Array.isArray(header) ? header[0] : header;
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${field} is required`);
  }
  return value;
}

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
  verifyOtp(@Req() req: Request, @Body() body: OtpVerifyPayload) {
    if (!body?.challengeId || !body?.code) {
      throw new BadRequestException('challengeId and code are required');
    }
    return this.auth.verifyOtp(
      body.challengeId,
      body.code,
      body.mfaToken,
      body.password,
      userAgentFrom(req),
    );
  }

  @Post('oauth/exchange')
  exchangeOAuth(@Req() req: Request, @Body() body: OAuthExchangePayload) {
    if (!body?.provider || !OAUTH_PROVIDER_IDS.includes(body.provider)) {
      throw new BadRequestException('Invalid OAuth provider');
    }
    return this.auth.exchangeOAuth(body, userAgentFrom(req));
  }

  @Post('password/login')
  loginWithPassword(@Req() req: Request, @Body() body: PasswordLoginPayload) {
    if (!body?.destination || !body?.password) {
      throw new BadRequestException('destination and password are required');
    }
    return this.auth.loginWithPassword(
      body.destination,
      body.password,
      userAgentFrom(req),
    );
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
  resetPassword(@Req() req: Request, @Body() body: PasswordResetPayload) {
    if (!body?.resetToken || !body?.password) {
      throw new BadRequestException('resetToken and password are required');
    }
    return this.auth.resetPassword(
      body.resetToken,
      body.password,
      userAgentFrom(req),
    );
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

  @Post('me/email/request')
  @UseGuards(JwtAuthGuard)
  requestEmailChange(
    @Req() req: AuthenticatedRequest,
    @Body() body: EmailChangeRequestPayload,
  ) {
    const email = requireNonEmptyString(body?.email, 'email');
    return this.auth.requestEmailChange(req.user.sub, email);
  }

  @Post('me/email/verify')
  @UseGuards(JwtAuthGuard)
  verifyEmailChange(
    @Req() req: AuthenticatedRequest,
    @Body() body: EmailChangeVerifyPayload,
  ) {
    const challengeId = requireNonEmptyString(body?.challengeId, 'challengeId');
    const code = requireNonEmptyString(body?.code, 'code');
    return this.auth.verifyEmailChange(req.user.sub, challengeId, code);
  }

  @Post('me/phone/reauth/identify')
  @UseGuards(JwtAuthGuard)
  identifyPhoneReauth(
    @Req() req: AuthenticatedRequest,
    @Body() body: PhoneReauthIdentifyPayload,
  ) {
    const email = requireNonEmptyString(body?.email, 'email');
    return this.auth.identifyPhoneReauth(req.user.sub, email);
  }

  @Post('me/phone/reauth/password')
  @UseGuards(JwtAuthGuard)
  reauthPhoneChangeWithPassword(
    @Req() req: AuthenticatedRequest,
    @Body() body: PhoneReauthPasswordPayload,
  ) {
    const password = requireNonEmptyString(body?.password, 'password');
    return this.auth.reauthPhoneChangeWithPassword(req.user.sub, password);
  }

  @Post('me/phone/reauth/google')
  @UseGuards(JwtAuthGuard)
  reauthPhoneChangeWithGoogle(
    @Req() req: AuthenticatedRequest,
    @Body() body: PhoneReauthGooglePayload,
  ) {
    const idToken = requireNonEmptyString(body?.idToken, 'idToken');
    return this.auth.reauthPhoneChangeWithGoogle(req.user.sub, idToken);
  }

  @Post('me/phone/reauth/otp/request')
  @UseGuards(JwtAuthGuard)
  requestPhoneReauthOtp(@Req() req: AuthenticatedRequest) {
    return this.auth.requestPhoneReauthOtp(req.user.sub);
  }

  @Post('me/phone/reauth/otp/verify')
  @UseGuards(JwtAuthGuard)
  verifyPhoneReauthOtp(
    @Req() req: AuthenticatedRequest,
    @Body() body: PhoneReauthOtpVerifyPayload,
  ) {
    const challengeId = requireNonEmptyString(body?.challengeId, 'challengeId');
    const code = requireNonEmptyString(body?.code, 'code');
    return this.auth.verifyPhoneReauthOtp(req.user.sub, challengeId, code);
  }

  @Post('me/phone/reauth/mfa')
  @UseGuards(JwtAuthGuard)
  verifyPhoneReauthMfa(
    @Req() req: AuthenticatedRequest,
    @Body() body: PhoneReauthMfaPayload,
  ) {
    const challengeId = requireNonEmptyString(body?.challengeId, 'challengeId');
    const code = requireNonEmptyString(body?.code, 'code');
    const mfaToken = requireNonEmptyString(body?.mfaToken, 'mfaToken');
    return this.auth.verifyPhoneReauthMfa(
      req.user.sub,
      challengeId,
      code,
      mfaToken,
    );
  }

  @Post('me/phone/request')
  @UseGuards(JwtAuthGuard)
  requestPhoneChange(
    @Req() req: AuthenticatedRequest,
    @Body() body: PhoneChangeRequestPayload,
  ) {
    const phone = requireNonEmptyString(body?.phone, 'phone');
    const reauthToken =
      typeof body?.reauthToken === 'string' ? body.reauthToken : undefined;
    return this.auth.requestPhoneChange(req.user.sub, phone, reauthToken);
  }

  @Post('me/phone/verify')
  @UseGuards(JwtAuthGuard)
  verifyPhoneChange(
    @Req() req: AuthenticatedRequest,
    @Body() body: PhoneChangeVerifyPayload,
  ) {
    const challengeId = requireNonEmptyString(body?.challengeId, 'challengeId');
    const code = requireNonEmptyString(body?.code, 'code');
    const reauthToken =
      typeof body?.reauthToken === 'string' ? body.reauthToken : undefined;
    return this.auth.verifyPhoneChange(
      req.user.sub,
      challengeId,
      code,
      reauthToken,
    );
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  sessions(@Req() req: AuthenticatedRequest) {
    return this.auth.listSessions(req.user.sub, req.user.sid);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async revokeSession(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    await this.auth.revokeSession(req.user.sub, id, req.user.sid);
  }

  @Post('refresh')
  refresh(@Req() req: Request, @Body() body: RefreshTokenPayload) {
    if (!body?.refreshToken) {
      throw new BadRequestException('refreshToken is required');
    }
    return this.auth.refresh(body.refreshToken, userAgentFrom(req));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: RefreshTokenPayload) {
    await this.auth.logout(body?.refreshToken);
  }
}
