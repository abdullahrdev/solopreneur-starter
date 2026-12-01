import type { PaymentProviderId } from './billing';

export interface DemoProduct {
  key: string;
  name: string;
  unitAmount: number;
  currency: string;
}

export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    key: 'starter_plan',
    name: 'Starter Plan',
    unitAmount: 2900,
    currency: 'usd',
  },
  {
    key: 'pro_plan',
    name: 'Pro Plan',
    unitAmount: 7900,
    currency: 'usd',
  },
];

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
  totalAmount: number;
  currency: string;
}

export interface AddCartItemPayload {
  productKey: string;
  quantity?: number;
}

export interface UpdateCartItemPayload {
  quantity: number;
}

export interface CartCheckoutPayload {
  provider: PaymentProviderId;
}
