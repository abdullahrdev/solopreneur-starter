import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from 'libphonenumber-js';

export type PhoneCountryCode = CountryCode;

export interface PhoneCountryOption {
  code: PhoneCountryCode;
  callingCode: string;
  label: string;
}

export function listPhoneCountries(): PhoneCountryOption[] {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return getCountries()
    .map((code) => {
      const callingCode = getCountryCallingCode(code);
      return {
        code,
        callingCode,
        label: `${names.of(code) ?? code} (+${callingCode})`,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function toE164Phone(
  country: string,
  nationalNumber: string,
): string | null {
  const trimmedCountry = country.trim().toUpperCase();
  const trimmedNumber = nationalNumber.trim();
  if (!trimmedCountry || !trimmedNumber) return null;

  const parsed = parsePhoneNumberFromString(
    trimmedNumber,
    trimmedCountry as CountryCode,
  );
  if (!parsed?.isValid()) return null;
  if (parsed.country && parsed.country !== trimmedCountry) return null;
  return parsed.format('E.164');
}

export function normalizeValidE164Phone(phone: string): string | null {
  const trimmed = phone.trim();
  if (!trimmed) return null;
  const parsed = parsePhoneNumberFromString(trimmed);
  if (!parsed?.isValid()) return null;
  return parsed.format('E.164');
}
