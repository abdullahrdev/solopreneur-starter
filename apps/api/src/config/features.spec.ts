import { enabledOtpChannels, enabledPayments } from './features';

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
});
