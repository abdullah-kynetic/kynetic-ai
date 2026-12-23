import type { EstimateInput } from '@/server/shop/estimates';

/** Fake data. Phones use the 555-01xx range. */
export const SAMPLE_ESTIMATES: Record<string, EstimateInput> = {
  insurance: {
    estimateNumber: 'EST-TEST-1001',
    claimNumber: 'CLM-TEST-7781',
    firstName: 'Sample',
    lastName: 'Insured',
    phone: '(253) 555-0101',
    vehicle: { year: 2019, make: 'Honda', model: 'Civic' },
    paymentType: 'insurance',
    insurer: 'Sample Mutual',
    totalCents: 482_550,
    source: 'test'
  },
  outOfPocket: {
    estimateNumber: 'EST-TEST-1002',
    firstName: 'Sample',
    lastName: 'Walkin',
    phone: '253-555-0102',
    vehicle: { year: 2015, make: 'Ford', model: 'F-150' },
    paymentType: 'out_of_pocket',
    totalCents: 135_000,
    source: 'test'
  },
  claimOnly: {
    claimNumber: 'clm test 9',
    firstName: 'Sample',
    phone: '+12535550103',
    paymentType: 'insurance',
    insurer: 'Sample Mutual',
    totalCents: 99_900,
    source: 'test'
  }
};
