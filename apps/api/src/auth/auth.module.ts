import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { JwtService } from './jwt.service';
import { EmailOtpChannel } from './otp/channels/email.channel';
import { TwilioWhatsAppOtpChannel } from './otp/channels/twilio-whatsapp.channel';
import { OtpService } from './otp/otp.service';

@Module({
  controllers: [AuthController],
  providers: [
    OtpService,
    JwtService,
    JwtAuthGuard,
    EmailOtpChannel,
    TwilioWhatsAppOtpChannel,
  ],
  exports: [JwtService, JwtAuthGuard, OtpService],
})
export class AuthModule {}
