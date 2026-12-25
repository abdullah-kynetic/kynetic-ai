import { parseCsv } from '../demo-generator/csv';
import type { PhoneLine, ScanInput } from './types';

// Lead rows (CSV) to scan inputs. Columns are matched by alias, like Tools/problem-scan/common.py.

const ALIASES: Record<string, string[]> = {
  name: ['name', 'business_name', 'company', 'company_name', 'title'],
  website: ['website', 'site', 'url', 'web'],
  metro: ['metro', 'market'],
  city: ['city'],
  state: ['state', 'st'],
  address: ['address', 'full_address', 'street'],
  category: ['category', 'main_category', 'type'],
  reviewCount: ['review_count', 'reviews', 'reviews_count', 'user_ratings_total'],
  rating: ['rating', 'stars', 'review_rating'],
  lineType: ['final_line_type', 'line_type', 'phone_type'],
  registeredYear: ['registered_year', 'sos_year', 'founded'],
  linkedinStaff: ['linkedin_staff', 'linkedin_employees', 'staff_count'],
  locations: ['locations', 'location_count'],
  permits: ['permits', 'permit_count']
};

const num = (v: string | undefined): number | null => {
  if (!v) return null;
  const n = Number(v.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

const US_STATES = new Set(
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(
    ' '
  )
);

/** ('Farmers Branch', 'TX') from '1234 Main St, Farmers Branch, TX 75234'. Empty strings when unreadable. */
export function parseAddress(address: string | undefined): { city: string; state: string } {
  const a = (address ?? '').trim();
  const m =
    /,\s*([A-Za-z][A-Za-z .'-]+?)\s*,\s*([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*(?:,?\s*(?:USA|United States))?\s*$/.exec(
      a
    );
  return m && US_STATES.has(m[2]) ? { city: m[1].trim(), state: m[2] } : { city: '', state: '' };
}

const line = (v: string | undefined): PhoneLine => {
  const s = (v ?? '').toLowerCase();
  return s === 'mobile' || s === 'landline' || s === 'voip' ? s : s ? 'unknown' : '';
};

export function inputsFromCsv(text: string, defaultMetro = ''): ScanInput[] {
  return parseCsv(text).flatMap((raw) => {
    const low = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k.trim().toLowerCase(), v])
    );
    const pick = (key: string) => ALIASES[key].map((a) => low[a]).find((v) => v) ?? '';
    const name = pick('name');
    if (!name) return [];
    const addr = parseAddress(pick('address'));
    return [
      {
        name,
        website: pick('website'),
        metro: pick('metro') || defaultMetro,
        city: pick('city') || addr.city,
        state: (pick('state') || addr.state).toUpperCase(),
        address: pick('address'),
        category: pick('category'),
        reviewCount: num(pick('reviewCount')),
        rating: num(pick('rating')),
        phoneLineType: line(pick('lineType')),
        registeredYear: num(pick('registeredYear')),
        linkedinStaff: num(pick('linkedinStaff')),
        locations: num(pick('locations')),
        permits: num(pick('permits'))
      } satisfies ScanInput
    ];
  });
}
