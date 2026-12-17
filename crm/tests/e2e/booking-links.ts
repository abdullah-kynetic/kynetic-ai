// Manage-link tokens for the seeded appointments in tests/e2e/server.ts (synthetic, test database only).
export const E2E_MANAGE_TOKEN = 'e2e-manage-token-0123456789abcdefABCDEF';
export const E2E_MANAGE_PAST_TOKEN = 'e2e-manage-past-token-0123456789abcdef';

// Staff calendar browser tests (SPEC-2-04): fixed appointment ids on tenant A's seeded "Contact a",
// one far-future weekday per test. They use the existing contact so tenant A's contact list (which
// the merge and contact-page tests depend on) stays as it was.
export const CAL_APPOINTMENTS = {
  drag: 'cccccccc-2040-4000-8000-000000000001',
  blocker: 'cccccccc-2040-4000-8000-000000000002',
  keyboard: 'cccccccc-2040-4000-8000-000000000003',
  phone: 'cccccccc-2040-4000-8000-000000000004',
  viewer: 'cccccccc-2040-4000-8000-000000000005'
} as const;
