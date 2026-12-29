import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from './guards/optional-jwt.guard';
import { RolesGuard } from './guards/roles.guard';
import { GoogleIdTokenVerifier } from './google-id-token.verifier';
import { JwtService } from './jwt.service';
import { EmailNotifyService } from './email-notify.service';
import { EmailOtpChannel } from './otp/channels/email.channel';
import { TwilioWhatsAppOtpChannel } from './otp/channels/twilio-whatsapp.channel';
import { OtpService } from './otp/otp.service';
import { RefreshTokenService } from './refresh-token.service';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    GoogleIdTokenVerifier,
    OtpService,
    JwtService,
    RefreshTokenService,
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    RolesGuard,
    EmailOtpChannel,
    EmailNotifyService,
    TwilioWhatsAppOtpChannel,
  ],
  exports: [
    AuthService,
    JwtService,
    RefreshTokenService,
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    RolesGuard,
    OtpService,
  ],
})
export class AuthModule {}
