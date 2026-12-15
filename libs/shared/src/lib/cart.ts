import type { PaymentProviderId } from './billing';

export interface ProductDto {
  key: string;
  name: string;
  unitAmount: number;
  currency: string;
  stock: number;
}

export interface CartItemDto {
  id: string;
  productKey: string;
  name: string;
  quantity: number;
  unitAmount: number;
  currency: string;
  lineTotal: number;
}

export interface CartDto {
  id: string;
  items: CartItemDto[];
  subtotal: number;
  discount: number;
  tax: number;
  totalAmount: number;
  currency: string;
  couponCode: string | null;
  couponError: string | null;
}

export interface AddCartItemPayload {
  productKey: string;
  quantity?: number;
}

export interface ApplyCouponPayload {
  code: string;
}

export interface UpdateCartItemPayload {
  quantity: number;
}

export interface CartCheckoutPayload {
  provider: PaymentProviderId;
}

export interface CancelCartCheckoutPayload {
  paymentId: string;
}
