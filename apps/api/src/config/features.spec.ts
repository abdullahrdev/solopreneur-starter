import {
  enabledOtpChannels,
  enabledPayments,
  resolveFeatureFlags,
} from './features';

describe('features helpers', () => {
  it('parses payment providers', () => {
    expect(enabledPayments('stripe,jazzcash')).toEqual(['stripe', 'jazzcash']);
  });

  it('ignores unknown payment providers', () => {
    expect(enabledPayments('stripe,paypal')).toEqual(['stripe']);
  });

  it('parses otp channels', () => {
    expect(enabledOtpChannels('email,whatsapp')).toEqual(['email', 'whatsapp']);
  });

  it('resolves feature flags from env strings', () => {
    expect(
      resolveFeatureFlags({
        FEATURE_CART: 'false',
        FEATURE_OAUTH_GOOGLE: 'true',
      }),
    ).toMatchObject({
      cart: false,
      oauthGoogle: true,
      adminDashboard: true,
    });
  });
});
