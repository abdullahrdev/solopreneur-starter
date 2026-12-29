import {
  listPhoneCountries,
  normalizeValidE164Phone,
  toE164Phone,
} from './phone';

describe('phone helpers', () => {
  it('builds E.164 from a country and national number', () => {
    expect(toE164Phone('PK', '3001234567')).toBe('+923001234567');
    expect(toE164Phone('US', '2025550123')).toBe('+12025550123');
  });

  it('rejects a national number with the wrong length for the country', () => {
    expect(toE164Phone('PK', '300123456')).toBeNull();
    expect(toE164Phone('PK', '30012345678')).toBeNull();
  });

  it('normalizes a valid E.164 number', () => {
    expect(normalizeValidE164Phone('+92 300 1234567')).toBe('+923001234567');
  });

  it('rejects an invalid E.164 number', () => {
    expect(normalizeValidE164Phone('+92300123456')).toBeNull();
    expect(normalizeValidE164Phone('3001234567')).toBeNull();
  });

  it('lists countries with calling codes', () => {
    const countries = listPhoneCountries();
    expect(countries.some((country) => country.code === 'PK')).toBe(true);
    expect(
      countries.find((country) => country.code === 'PK')?.callingCode,
    ).toBe('92');
  });
});
