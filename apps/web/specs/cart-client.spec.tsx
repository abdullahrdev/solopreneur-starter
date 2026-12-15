import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CartClient } from '../src/components/cart/cart-client';

function json(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

function cart(quantity: number, discount = 0) {
  const subtotal = 2900 * quantity;
  const tax = Math.round(((subtotal - discount) * 10) / 100);
  return {
    id: 'cart1',
    items: [
      {
        id: 'item1',
        productKey: 'starter_plan',
        name: 'Starter Plan',
        quantity,
        unitAmount: 2900,
        currency: 'usd',
        lineTotal: 2900 * quantity,
      },
    ],
    subtotal,
    discount,
    tax,
    totalAmount: subtotal - discount + tax,
    currency: 'usd',
    couponCode: null as string | null,
    couponError: null as string | null,
  };
}

describe('CartClient stock errors', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockClear();
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 10,
          },
        ]);
      }
      if (url.includes('/cart/items/')) {
        const body = JSON.parse(String(init?.body)) as { quantity: number };
        if (body.quantity > 10) {
          return json({ message: 'Insufficient stock for Starter Plan' }, 400);
        }
        return json(cart(body.quantity));
      }
      if (url.endsWith('/cart/checkout/cancel')) return json(cart(10));
      if (url.endsWith('/cart/checkout')) {
        return json({ checkoutUrl: 'about:blank' });
      }
      if (url.endsWith('/cart')) return json(cart(10));
      return json({ message: `unexpected ${url}` }, 500);
    });
    global.fetch = fetchMock as typeof fetch;
    document.cookie = 'starter_guest_session=guest-1';
    window.history.pushState(null, '', '/cart');
    process.env.NEXT_PUBLIC_PAYMENT_PROVIDERS = 'stripe';
  });

  it('clears an insufficient-stock error after the quantity becomes valid', async () => {
    render(<CartClient />);

    expect(await screen.findByText('10')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+' }));

    expect(
      await screen.findByText('Insufficient stock for Starter Plan'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '-' })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: '-' }));

    await waitFor(() => {
      expect(
        screen.queryByText('Insufficient stock for Starter Plan'),
      ).not.toBeInTheDocument();
      expect(screen.getByText('9')).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Checkout' })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Checkout' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((call) =>
          String(call[0]).endsWith('/cart/checkout'),
        ),
      ).toBe(true);
    });
    expect(
      screen.queryByText('Insufficient stock for Starter Plan'),
    ).not.toBeInTheDocument();
  });

  it('keeps Checkout enabled while the quantity is updating', async () => {
    let releaseQuantity: (() => void) | undefined;
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 10,
          },
        ]);
      }
      if (url.includes('/cart/items/')) {
        const body = JSON.parse(String(init?.body)) as { quantity: number };
        return new Promise((resolve) => {
          releaseQuantity = () => {
            resolve({
              ok: true,
              status: 200,
              json: async () => cart(body.quantity),
            });
          };
        });
      }
      if (url.endsWith('/cart')) return json(cart(10));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);
    expect(await screen.findByText('10')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '-' }));

    await waitFor(() => {
      expect(releaseQuantity).toBeDefined();
    });
    expect(screen.getByRole('button', { name: 'Checkout' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '-' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Starter Plan/ })).toBeEnabled();

    releaseQuantity?.();
    await waitFor(() => {
      expect(screen.getByText('9')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Checkout' })).toBeEnabled();
  });

  it('keeps cart lines in place when a quantity update returns them reversed', async () => {
    const line = (
      id: string,
      name: string,
      productKey: string,
      quantity: number,
      unitAmount: number,
    ) => ({
      id,
      productKey,
      name,
      quantity,
      unitAmount,
      currency: 'usd',
      lineTotal: unitAmount * quantity,
    });
    const cartBody = (starterQty: number, reversed: boolean) => {
      const items = [
        line('starter', 'Starter Plan', 'starter_plan', starterQty, 2900),
        line('pro', 'Pro Plan', 'pro_plan', 2, 7900),
      ];
      const ordered = reversed ? [...items].reverse() : items;
      const subtotal = ordered.reduce((sum, item) => sum + item.lineTotal, 0);
      const tax = Math.round((subtotal * 10) / 100);
      return {
        id: 'cart1',
        items: ordered,
        subtotal,
        discount: 0,
        tax,
        totalAmount: subtotal + tax,
        currency: 'usd',
        couponCode: null,
        couponError: null,
      };
    };

    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'pro_plan',
            name: 'Pro Plan',
            unitAmount: 7900,
            currency: 'usd',
            stock: 5,
          },
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 10,
          },
        ]);
      }
      if (url.includes('/cart/items/')) return json(cartBody(2, true));
      if (url.endsWith('/cart')) return json(cartBody(1, false));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);
    expect(await screen.findByText('1')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '+' })[0]);

    await waitFor(() => {
      expect(screen.getAllByText('2')).toHaveLength(2);
    });
    const names = screen
      .getAllByText(/^(Starter Plan|Pro Plan)$/)
      .map((node) => node.textContent);
    expect(names).toEqual(['Starter Plan', 'Pro Plan']);
  });

  it('deletes a line whose quantity is above the available stock', async () => {
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 1,
          },
        ]);
      }
      if (url.endsWith('/cart/items/item1') && init?.method === 'DELETE') {
        return json({
          id: 'cart1',
          items: [],
          totalAmount: 0,
          currency: 'usd',
        });
      }
      if (url.endsWith('/cart')) return json(cart(12));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);
    expect(await screen.findByText('12')).toBeInTheDocument();
    expect(screen.getByText(/Total: 382.80 USD/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(screen.getByText('Cart is empty.')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Total:/)).not.toBeInTheDocument();
    const remove = fetchMock.mock.calls.find((call) => {
      const init = call[1] as RequestInit | undefined;
      return (
        String(call[0]).endsWith('/cart/items/item1') &&
        init?.method === 'DELETE'
      );
    });
    expect(remove).toBeTruthy();
  });

  it('shows Out of Stock on the catalog button and the cart line', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 0,
          },
        ]);
      }
      if (url.endsWith('/cart')) return json(cart(1));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);

    expect(
      await screen.findByRole('button', {
        name: 'Starter Plan (29.00 USD) · Out of Stock',
      }),
    ).toBeDisabled();
    expect(screen.getByText('Out of Stock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
    expect(screen.queryByText(/0 in stock/)).not.toBeInTheDocument();
  });

  it.each(['stripe', 'jazzcash', 'easypaisa'] as const)(
    'shows an empty cart after a confirmed %s payment',
    async (provider) => {
      window.history.pushState(
        null,
        '',
        '/cart?checkout=success&paymentId=pay1',
      );
      fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/session')) return json({ accessToken: null });
        if (url.endsWith('/billing/payments/pay1')) {
          return json({ id: 'pay1', status: 'completed', provider });
        }
        if (url.endsWith('/products')) {
          return json([
            {
              key: 'starter_plan',
              name: 'Starter Plan',
              unitAmount: 2900,
              currency: 'usd',
              stock: 10,
            },
          ]);
        }
        if (url.endsWith('/cart')) {
          return json({
            id: 'cart1',
            items: [],
            totalAmount: 0,
            currency: 'usd',
          });
        }
        return json({ message: `unexpected ${url}` }, 500);
      });

      render(<CartClient />);

      expect(await screen.findByText('Payment confirmed')).toBeInTheDocument();
      expect(screen.getByText('Cart is empty.')).toBeInTheDocument();
      expect(
        fetchMock.mock.calls.some((call) => {
          const init = call[1] as RequestInit | undefined;
          return init?.method === 'DELETE';
        }),
      ).toBe(false);
    },
  );

  it.each(['pending', 'failed', 'cancelled'] as const)(
    'keeps the cart when a success return is still %s',
    async (status) => {
      window.history.pushState(
        null,
        '',
        '/cart?checkout=success&paymentId=pay1',
      );
      fetchMock.mockImplementation((input: RequestInfo) => {
        const url = String(input);
        if (url.endsWith('/api/session')) return json({ accessToken: null });
        if (url.endsWith('/billing/payments/pay1')) {
          return json({ id: 'pay1', status, provider: 'stripe' });
        }
        if (url.endsWith('/products')) {
          return json([
            {
              key: 'starter_plan',
              name: 'Starter Plan',
              unitAmount: 2900,
              currency: 'usd',
              stock: 10,
            },
          ]);
        }
        if (url.endsWith('/cart')) return json(cart(1));
        return json({ message: `unexpected ${url}` }, 500);
      });

      render(<CartClient />);

      expect(await screen.findByText('1')).toBeInTheDocument();
      expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
      expect(screen.queryByText('Cart is empty.')).not.toBeInTheDocument();
    },
  );

  it('releases stock when the customer cancels checkout', async () => {
    window.history.pushState(
      null,
      '',
      '/cart?checkout=cancelled&paymentId=pay1',
    );

    render(<CartClient />);

    await waitFor(() => {
      const cancel = fetchMock.mock.calls.find((call) =>
        String(call[0]).endsWith('/cart/checkout/cancel'),
      );
      expect(cancel).toBeTruthy();
      const init = cancel?.[1] as RequestInit;
      expect(init.method).toBe('POST');
      expect(JSON.parse(String(init.body))).toEqual({ paymentId: 'pay1' });
    });
    expect(await screen.findByText('Payment Cancelled')).toBeInTheDocument();
  });

  it('applies a coupon and shows the price breakdown', async () => {
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 10,
          },
        ]);
      }
      if (url.endsWith('/cart/coupon') && init?.method === 'POST') {
        return json({ ...cart(1, 290), couponCode: 'SAVE10' });
      }
      if (url.endsWith('/cart')) return json(cart(1));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);
    expect(await screen.findByText('Subtotal: 29.00 USD')).toBeInTheDocument();
    expect(screen.getByText('Tax: 2.90 USD')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Coupon code'), {
      target: { value: 'save10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(await screen.findByText('Applied: SAVE10')).toBeInTheDocument();
    expect(screen.getByText('Discount: 2.90 USD')).toBeInTheDocument();
    expect(screen.getByText('Tax: 2.61 USD')).toBeInTheDocument();
    expect(screen.getByText('Total: 28.71 USD')).toBeInTheDocument();
  });

  it('shows an error when the coupon code is invalid', async () => {
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/products')) return json([]);
      if (url.endsWith('/cart/coupon') && init?.method === 'POST') {
        return json({ message: 'Coupon is invalid' }, 400);
      }
      if (url.endsWith('/cart')) return json(cart(1));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);
    expect(await screen.findByLabelText('Coupon code')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Coupon code'), {
      target: { value: 'NOPE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(await screen.findByText('Coupon is invalid')).toBeInTheDocument();
  });

  it('shows USD totals for Stripe and PKR totals for JazzCash', async () => {
    process.env.NEXT_PUBLIC_PAYMENT_PROVIDERS = 'stripe,jazzcash';
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/features')) return json({ usdToPkrRate: 280 });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 10,
          },
        ]);
      }
      if (url.endsWith('/cart')) return json(cart(1));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);

    expect(await screen.findByText('Subtotal: 29.00 USD')).toBeInTheDocument();
    expect(screen.getByText('Discount: 0.00 USD')).toBeInTheDocument();
    expect(screen.getByText('Tax: 2.90 USD')).toBeInTheDocument();
    expect(screen.getByText('Total: 31.90 USD')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Starter Plan (29.00 USD) · 10 in stock',
      }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'jazzcash' },
    });

    expect(
      await screen.findByText('Subtotal: 8120.00 PKR'),
    ).toBeInTheDocument();
    expect(screen.getByText('Discount: 0.00 PKR')).toBeInTheDocument();
    expect(screen.getByText('Tax: 812.00 PKR')).toBeInTheDocument();
    expect(screen.getByText('Total: 8932.00 PKR')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Starter Plan (29.00 USD) · 10 in stock',
      }),
    ).toBeInTheDocument();
  });

  it('does not show a PKR total when the wallet rate is missing', async () => {
    process.env.NEXT_PUBLIC_PAYMENT_PROVIDERS = 'stripe,jazzcash';
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/features')) return json({ usdToPkrRate: null });
      if (url.endsWith('/products')) {
        return json([
          {
            key: 'starter_plan',
            name: 'Starter Plan',
            unitAmount: 2900,
            currency: 'usd',
            stock: 10,
          },
        ]);
      }
      if (url.endsWith('/cart')) return json(cart(1));
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);
    expect(await screen.findByText('Total: 31.90 USD')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'jazzcash' },
    });

    expect(
      await screen.findByText(
        'USD to PKR rate is unavailable. Wallet totals cannot be shown.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\d+\.\d{2} PKR/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checkout' })).toBeDisabled();
  });

  it('explains that Stripe cannot charge a PKR cart', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/features')) return json({ usdToPkrRate: 280 });
      if (url.endsWith('/products')) return json([]);
      if (url.endsWith('/cart')) {
        return json({
          ...cart(1),
          items: [
            {
              ...cart(1).items[0],
              unitAmount: 50000,
              currency: 'pkr',
              lineTotal: 50000,
            },
          ],
          subtotal: 50000,
          discount: 0,
          tax: 5000,
          totalAmount: 55000,
          currency: 'pkr',
        });
      }
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);

    expect(
      await screen.findByText('Stripe does not support PKR checkout.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        'USD to PKR rate is unavailable. Wallet totals cannot be shown.',
      ),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Total: 550.00 PKR')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checkout' })).toBeDisabled();
  });

  it('shows PKR totals for a PKR cart on JazzCash without a rate', async () => {
    process.env.NEXT_PUBLIC_PAYMENT_PROVIDERS = 'jazzcash';
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/api/session')) return json({ accessToken: null });
      if (url.endsWith('/features')) return json({ usdToPkrRate: null });
      if (url.endsWith('/products')) return json([]);
      if (url.endsWith('/cart')) {
        return json({
          ...cart(1),
          items: [
            {
              ...cart(1).items[0],
              unitAmount: 50000,
              currency: 'pkr',
              lineTotal: 50000,
            },
          ],
          subtotal: 50000,
          discount: 0,
          tax: 5000,
          totalAmount: 55000,
          currency: 'pkr',
        });
      }
      return json({ message: `unexpected ${url}` }, 500);
    });

    render(<CartClient />);

    expect(await screen.findByText('Total: 550.00 PKR')).toBeInTheDocument();
    expect(screen.getByText('Subtotal: 500.00 PKR')).toBeInTheDocument();
    expect(
      screen.queryByText(
        'USD to PKR rate is unavailable. Wallet totals cannot be shown.',
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Stripe does not support PKR checkout.'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checkout' })).toBeEnabled();
  });

  it('shows a success message after checkout=success without cancelling', async () => {
    window.history.pushState(null, '', '/cart?checkout=success&paymentId=pay1');

    render(<CartClient />);

    expect(
      await screen.findByText(
        'Payment received. Your checkout was successful.',
      ),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some((call) =>
        String(call[0]).endsWith('/cart/checkout/cancel'),
      ),
    ).toBe(false);
  });
});
