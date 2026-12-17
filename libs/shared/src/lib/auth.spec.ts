import { PASSWORD_MIN_LENGTH, PASSWORD_RULES, validatePassword } from './auth';

describe('validatePassword', () => {
  it('accepts a strong password', () => {
    expect(validatePassword('Abcdef1!')).toEqual({ ok: true });
  });

  it('rejects empty or short passwords', () => {
    expect(validatePassword('')).toEqual({
      ok: false,
      message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    });
    expect(validatePassword('Ab1!xy')).toEqual({
      ok: false,
      message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    });
  });

  it('rejects missing uppercase', () => {
    expect(validatePassword('abcdef1!')).toEqual({
      ok: false,
      message: 'Password must include an uppercase letter',
    });
  });

  it('rejects missing lowercase', () => {
    expect(validatePassword('ABCDEF1!')).toEqual({
      ok: false,
      message: 'Password must include a lowercase letter',
    });
  });

  it('rejects missing number', () => {
    expect(validatePassword('Abcdefg!')).toEqual({
      ok: false,
      message: 'Password must include a number',
    });
  });

  it('rejects missing symbol', () => {
    expect(validatePassword('Abcdefg1')).toEqual({
      ok: false,
      message: 'Password must include a symbol',
    });
  });

  it('exposes human-readable rules for UI', () => {
    expect(PASSWORD_RULES).toHaveLength(5);
    expect(PASSWORD_RULES[0]).toContain(String(PASSWORD_MIN_LENGTH));
  });
});
