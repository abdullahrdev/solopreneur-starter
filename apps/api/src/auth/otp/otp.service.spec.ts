import { hashOtp } from './otp-hash';

describe('hashOtp', () => {
  it('hashes consistently', () => {
    expect(hashOtp('123456')).toBe(hashOtp('123456'));
  });

  it('differs for different codes', () => {
    expect(hashOtp('123456')).not.toBe(hashOtp('654321'));
  });
});
