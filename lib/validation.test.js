import assert from 'node:assert/strict';
import {
  isValidEmail,
  isValidBDPhone,
  normalizePhone,
  isValidUsername,
  normalizeUsername,
  isValidPassword,
  parseContact,
  resolveIdentifier,
  normalizeText,
  validateSignUp,
  validateLogin,
  validateProfileUpdate,
  validateNews,
  validateCropAssess,
} from './validation.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Existing helper compatibility + malformed input safety
test('existing email/phone/username helpers handle valid and malformed inputs safely', () => {
  assert.equal(isValidEmail('  Farmer@Example.COM '), true);
  assert.equal(isValidEmail(null), false);
  assert.equal(isValidEmail(12345), false);
  assert.equal(isValidEmail('bad-email'), false);

  assert.equal(isValidBDPhone('+88017-1234-5678'), true);
  assert.equal(normalizePhone('+88017 1234 5678'), '01712345678');
  assert.equal(isValidBDPhone('01212345678'), false);
  assert.equal(isValidBDPhone(undefined), false);
  assert.equal(normalizePhone(null), '');

  assert.equal(isValidUsername('  Rahim_01 '), true);
  assert.equal(normalizeUsername('  Rahim_01 '), 'rahim_01');
  assert.equal(isValidUsername('1rahim'), false);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername({}), false);

  assert.deepEqual(parseContact('01812345678'), {
    type: 'phone',
    email: null,
    phone: '01812345678',
    authEmail: '01812345678@phone.krishibondhu.app',
  });
  assert.equal(parseContact('   '), null);
  assert.equal(parseContact(undefined), null);
  assert.equal(resolveIdentifier(' +8801712345678 '), '01712345678');
  assert.equal(resolveIdentifier(null), '');
});

// 2. Password whitespace & bounds rules
test('isValidPassword rejects leading/trailing spaces, short, oversized, and non-string passwords', () => {
  assert.equal(isValidPassword('Pass1234'), true);
  assert.equal(isValidPassword(' Pass1234'), false);
  assert.equal(isValidPassword('Pass1234 '), false);
  assert.equal(isValidPassword('Short1'), false);
  assert.equal(isValidPassword('OnlyLettersHere'), false);
  assert.equal(isValidPassword('12345678'), false);
  assert.equal(isValidPassword('A1' + 'a'.repeat(127)), false);
  assert.equal(isValidPassword(12345678), false);
  assert.equal(isValidPassword(null), false);
});

// 3. Valid signup with Bangla Unicode + conjuncts (যুক্তবর্ণ) and BD phone
test('validateSignUp normalizes Bangla conjuncts and BD phone without mutating input', () => {
  const input = {
    username: ' Rahim_Mia ',
    full_name: '  রহিম\u200D উদ্দিন (কৃষক)  ',
    district: ' চাঁপাইনবাবগঞ্জ ',
    contact: '+88 01712-345678',
    password: 'StrongPass1',
    confirm: 'StrongPass1',
  };
  const snapshot = JSON.stringify(input);
  const res = validateSignUp(input);

  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(res.valid, true);
  assert.deepEqual(res.errors, {});
  assert.deepEqual(res.strippedFields, []);
  assert.deepEqual(res.data, {
    username: 'rahim_mia',
    full_name: 'রহিম\u200D উদ্দিন (কৃষক)',
    district: 'চাঁপাইনবাবগঞ্জ',
    contact_email: '',
    phone: '01712345678',
    authEmail: '01712345678@phone.krishibondhu.app',
  });
});

// 4. contact_present enforcement on signup
test('validateSignUp rejects missing/invalid contact (contact_present) with errId', () => {
  const res = validateSignUp({
    username: 'rahim_01',
    full_name: 'Rahim',
    district: 'Dhaka',
    contact: '   ',
    password: 'StrongPass1',
    confirm: 'StrongPass1',
  });
  assert.equal(res.valid, false);
  assert.equal(res.errors.contact, 'errId');
});

// 5. Role tampering & privileged fields rejected & stripped
test('validateSignUp and validateProfileUpdate reject and strip privileged fields', () => {
  const signupRes = validateSignUp({
    username: 'rahim_02',
    full_name: 'Rahim',
    contact: 'rahim@example.com',
    password: 'StrongPass1',
    role: 'admin',
    id: '00000000-0000-0000-0000-000000000000',
  });
  assert.equal(signupRes.valid, false);
  assert.equal(signupRes.errors.general, 'errGeneric');
  assert.deepEqual(signupRes.strippedFields, ['role', 'id']);
  assert.equal('role' in signupRes.data, false);
  assert.equal('id' in signupRes.data, false);

  const profileRes = validateProfileUpdate({
    full_name: '  রহিম উদ্দিন  ',
    district: 'চাঁপাইনবাবগঞ্জ',
    role: 'admin',
    auth_email: 'evil@example.com',
  });
  assert.equal(profileRes.valid, false);
  assert.equal(profileRes.errors.general, 'errGeneric');
  assert.deepEqual(profileRes.strippedFields, ['role', 'auth_email']);
  assert.deepEqual(profileRes.data, {
    full_name: 'রহিম উদ্দিন',
    district: 'চাঁপাইনবাবগঞ্জ',
  });
});

// 6. Valid ProfileScreen update
test('validateProfileUpdate normalizes Bangla name and district cleanly', () => {
  const res = validateProfileUpdate({
    full_name: '  রহিম উদ্দিন  ',
    district: '  চাঁপাইনবাবগঞ্জ  ',
  });
  assert.equal(res.valid, true);
  assert.deepEqual(res.errors, {});
  assert.deepEqual(res.data, {
    full_name: 'রহিম উদ্দিন',
    district: 'চাঁপাইনবাবগঞ্জ',
  });
});

// 7. Login validation
test('validateLogin validates identifier and password whitespace', () => {
  const ok = validateLogin({ loginId: '  Rahim_01 ', password: 'StrongPass1' });
  assert.equal(ok.valid, true);
  assert.equal(ok.data.identifier, 'rahim_01');

  const badSpace = validateLogin({ loginId: 'rahim_01', password: ' StrongPass1' });
  assert.equal(badSpace.valid, false);
  assert.equal(badSpace.errors.pass, 'errPass');

  const empty = validateLogin({ loginId: '   ', password: '' });
  assert.equal(empty.valid, false);
  assert.equal(empty.errors.contact, 'errLoginId');
  assert.equal(empty.errors.pass, 'errPassRequired');
});

// 8. News validation (AdminScreen.js + schema.sql bounds)
test('validateNews accepts Bangla news with <= 4 valid URLs and rejects invalid payloads', () => {
  const ok = validateNews({
    title: '  ধানের ব্লাস্ট রোগ প্রতিরোধ  ',
    body: '  বোরো মৌসুমে সঠিক মাত্রায় ছত্রাকনাশক ব্যবহার করুন।  ',
    image_urls: ['https://example.com/1.jpg', 'https://example.com/2.png'],
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.data.title, 'ধানের ব্লাস্ট রোগ প্রতিরোধ');

  const tooMany = validateNews({
    title: 'Valid title',
    body: 'Valid body',
    image_urls: [
      'https://example.com/1.jpg',
      'https://example.com/2.jpg',
      'https://example.com/3.jpg',
      'https://example.com/4.jpg',
      'https://example.com/5.jpg',
    ],
  });
  assert.equal(tooMany.valid, false);
  assert.equal(tooMany.errors.image_urls, 'errNews');

  const badUrl = validateNews({
    title: 'Valid title',
    body: 'Valid body',
    image_urls: ['javascript:alert(1)'],
  });
  assert.equal(badUrl.valid, false);
  assert.equal(badUrl.errors.image_urls, 'errNews');
});

// 9. Crop assessment validation (CropAssessScreen.js)
test('validateCropAssess validates base64, mediaType, and lang in [en, bn]', () => {
  const ok = validateCropAssess({
    imageBase64: 'SGVsbG8=',
    mediaType: 'image/JPEG',
    lang: 'bn',
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.data, {
    imageBase64: 'SGVsbG8=',
    mediaType: 'image/jpeg',
    lang: 'bn',
  });

  const badLang = validateCropAssess({
    imageBase64: 'SGVsbG8=',
    mediaType: 'image/png',
    lang: 'fr',
  });
  assert.equal(badLang.valid, false);
  assert.equal(badLang.errors.lang, 'errScan');
});

// 10. Non-object / null / array / oversized inputs never throw
test('all validators handle null, undefined, arrays, and oversized strings without throwing', () => {
  for (const bad of [null, undefined, [], 42, 'string']) {
    assert.equal(validateSignUp(bad).valid, false);
    assert.equal(validateLogin(bad).valid, false);
    assert.equal(validateProfileUpdate(bad).valid, false);
    assert.equal(validateNews(bad).valid, false);
    assert.equal(validateCropAssess(bad).valid, false);
  }
  assert.equal(normalizeText(null), '');
  assert.equal(validateNews({ title: 'a'.repeat(151), body: 'Valid body' }).valid, false);
});

const sampleNormalized = validateProfileUpdate({
  full_name: '  রহিম উদ্দিন  ',
  district: 'চাঁপাইনবাবগঞ্জ',
});
console.log(`\nALL ${passed} TESTS PASSED`);
console.log('SAMPLE_NORMALIZED_OUTPUT:', JSON.stringify(sampleNormalized));
