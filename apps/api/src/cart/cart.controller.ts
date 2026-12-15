import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  AddCartItemPayload,
  ApplyCouponPayload,
  CancelCartCheckoutPayload,
  CartCheckoutPayload,
  UpdateCartItemPayload,
} from '@starter/shared';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt.guard';
import type { OptionalAuthRequest } from '../auth/guards/jwt-auth.guard';
import { CartService } from './cart.service';

@Controller('cart')
@UseGuards(OptionalJwtAuthGuard)
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  getCart(
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    return this.cart.getCart(req.user?.sub, sessionId);
  }

  @Post('items')
  addItem(
    @Body() body: AddCartItemPayload,
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    return this.cart.addItem(body, req.user?.sub, sessionId);
  }

  @Patch('items/:id')
  updateItem(
    @Param('id') id: string,
    @Body() body: UpdateCartItemPayload,
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    return this.cart.updateItem(id, body?.quantity, req.user?.sub, sessionId);
  }

  @Delete('items/:id')
  removeItem(
    @Param('id') id: string,
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    return this.cart.removeItem(id, req.user?.sub, sessionId);
  }

  @Post('coupon')
  applyCoupon(
    @Body() body: ApplyCouponPayload,
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    if (!body?.code?.trim()) {
      throw new BadRequestException('Coupon is invalid');
    }
    return this.cart.applyCoupon(body.code, req.user?.sub, sessionId);
  }

  @Delete('coupon')
  removeCoupon(
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    return this.cart.removeCoupon(req.user?.sub, sessionId);
  }

  @Post('checkout/cancel')
  cancelCheckout(
    @Body() body: CancelCartCheckoutPayload,
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    if (!body?.paymentId?.trim()) {
      throw new BadRequestException('paymentId is required');
    }
    return this.cart.cancelCheckout(body.paymentId, req.user?.sub, sessionId);
  }

  @Post('checkout')
  checkout(
    @Body() body: CartCheckoutPayload,
    @Req() req: OptionalAuthRequest,
    @Headers('x-session-id') sessionId?: string,
  ) {
    return this.cart.checkout(body, req.user?.sub, sessionId);
  }
}
