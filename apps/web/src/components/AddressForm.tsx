import { COUNTRIES, type AddressInput, type Country } from '@fena/shared';

export const emptyAddress = (country: Country): AddressInput => ({
  firstName: '',
  lastName: '',
  line1: '',
  line2: '',
  city: '',
  postcode: '',
  country,
  phone: '',
});

const FIELDS: [keyof AddressInput, string, string?][] = [
  ['firstName', 'First name', 'given-name'],
  ['lastName', 'Last name', 'family-name'],
  ['line1', 'Address line 1', 'address-line1'],
  ['line2', 'Address line 2 (optional)', 'address-line2'],
  ['city', 'City', 'address-level2'],
  ['postcode', 'Postcode', 'postal-code'],
  ['phone', 'Phone', 'tel'],
];

export function AddressForm({ value, onChange, idPrefix }: { value: AddressInput; onChange: (a: AddressInput) => void; idPrefix: string }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {FIELDS.map(([key, label, auto]) => (
        <div key={key}>
          <label className="label" htmlFor={`${idPrefix}-${key}`}>
            {label}
          </label>
          <input
            id={`${idPrefix}-${key}`}
            className="input"
            autoComplete={auto}
            value={(value[key] as string | null | undefined) ?? ''}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
          />
        </div>
      ))}
      <div>
        <label className="label" htmlFor={`${idPrefix}-country`}>
          Country
        </label>
        <select
          id={`${idPrefix}-country`}
          className="input"
          value={value.country}
          onChange={(e) => onChange({ ...value, country: e.target.value as Country })}
        >
          {COUNTRIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function isComplete(a: AddressInput) {
  return !!(a.firstName && a.lastName && a.line1 && a.city && a.postcode && a.phone);
}
