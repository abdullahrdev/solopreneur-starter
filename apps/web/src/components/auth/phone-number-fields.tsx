'use client';

import { useMemo } from 'react';
import { listPhoneCountries, toE164Phone } from '@starter/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Props = {
  country: string;
  nationalNumber: string;
  onCountryChange: (country: string) => void;
  onNationalNumberChange: (value: string) => void;
  disabled?: boolean;
};

export function PhoneNumberFields({
  country,
  nationalNumber,
  onCountryChange,
  onNationalNumberChange,
  disabled,
}: Props) {
  const countries = useMemo(() => listPhoneCountries(), []);

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="phone-country">Country</Label>
        <select
          id="phone-country"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
          value={country}
          onChange={(e) => onCountryChange(e.target.value)}
          disabled={disabled}
        >
          {countries.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="phone-national">Phone number</Label>
        <Input
          id="phone-national"
          inputMode="tel"
          autoComplete="tel-national"
          value={nationalNumber}
          onChange={(e) => onNationalNumberChange(e.target.value)}
          disabled={disabled}
        />
      </div>
    </div>
  );
}

export function composePhoneOrThrow(country: string, nationalNumber: string) {
  const e164 = toE164Phone(country, nationalNumber);
  if (!e164) {
    throw new Error('Enter a valid phone number for the selected country');
  }
  return e164;
}
