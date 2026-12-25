import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, isPhoneValid, formatPhone, telHref, PHONE_PLACEHOLDER } from '../src/config.js';
import { goodConfig, loadExample } from './helpers.js';

test('a good config has no errors', () => {
  assert.deepEqual(validateConfig(goodConfig()), []);
});

test('both example configs validate', () => {
  assert.deepEqual(validateConfig(loadExample('laredo-crane-rental')), []);
  assert.deepEqual(validateConfig(loadExample('tyler-septic-service')), []);
});

for (const field of ['service', 'town', 'state', 'phone', 'site_url', 'intro', 'services', 'service_areas', 'faqs']) {
  test(`missing "${field}" fails with a clear message`, () => {
    const c = /** @type {Record<string, unknown>} */ (goodConfig());
    delete c[field];
    const errors = validateConfig(c);
    assert.equal(errors.length, 1, errors.join('; '));
    assert.match(errors[0], new RegExp(`"${field}"`));
    assert.match(errors[0], /missing required field/);
  });
}

test('empty lists and blank text count as missing', () => {
  const c = { ...goodConfig(), services: [], faqs: [], intro: '   ' };
  const errors = validateConfig(c);
  assert.equal(errors.length, 3);
});

test('non-object config is rejected', () => {
  assert.deepEqual(validateConfig(null), ['config must be a JSON object']);
  assert.deepEqual(validateConfig([]), ['config must be a JSON object']);
});

test('phone: placeholder and real formats pass, wrong placeholders fail', () => {
  assert.ok(isPhoneValid(PHONE_PLACEHOLDER));
  assert.ok(isPhoneValid('(956) 555-0100'));
  assert.ok(isPhoneValid('+1 956-555-0100'));
  assert.ok(isPhoneValid('9565550100'));
  assert.ok(!isPhoneValid('[PHONE]'));
  assert.ok(!isPhoneValid('[tracking number]'));
  assert.ok(!isPhoneValid('pending'));
  assert.ok(!isPhoneValid('555-0100'));
  assert.ok(!isPhoneValid(''));
  const errors = validateConfig({ ...goodConfig(), phone: '[PHONE]' });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"phone" must be a 10 digit US number or exactly \[TRACKING NUMBER\]/);
});

test('phone formatting and tel links', () => {
  assert.equal(formatPhone('9565550100'), '(956) 555-0100');
  assert.equal(telHref('(956) 555-0100'), 'tel:+19565550100');
  assert.equal(telHref(PHONE_PLACEHOLDER), 'tel:');
});

test('state and site_url are checked', () => {
  assert.match(validateConfig({ ...goodConfig(), state: 'Texas' })[0], /two-letter/);
  assert.match(validateConfig({ ...goodConfig(), site_url: 'http://x.example/' })[0], /https/);
  assert.match(validateConfig({ ...goodConfig(), site_url: 'nope' })[0], /site_url/);
  assert.deepEqual(validateConfig({ ...goodConfig(), site_url: '[SITE URL]' }), []);
});

test('invented claims in config text are rejected', () => {
  const claims = ['Family owned and trusted', '20 years in business', 'Five-star service', 'See our reviews', 'The best crane in town', 'License # 12345', 'Since 1999'];
  for (const text of claims) {
    const errors = validateConfig({ ...goodConfig(), intro: text });
    assert.equal(errors.length, 1, `should reject: ${text}`);
    assert.match(errors[0], /claim this template does not allow/);
  }
});
