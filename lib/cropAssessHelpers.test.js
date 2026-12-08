import assert from 'node:assert/strict';
import {
  MAX_CROP_IMAGE_BYTES,
  MAX_CROP_TEXT_CHARS,
  mapCropAssessError,
  normalizeCropAssessResponse,
  prepareCropAssessRequest,
} from './cropAssessHelpers.js';
import { getCopy } from '../copy.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Valid en and bn payloads
test('prepareCropAssessRequest builds valid en and bn text payloads', () => {
  const enRes = prepareCropAssessRequest({
    crop: '  Rice  ',
    symptoms: '  Yellowing leaves with brown spots  ',
    lang: 'en',
  });
  assert.equal(enRes.valid, true);
  assert.deepEqual(enRes.errors, {});
  assert.deepEqual(enRes.payload, {
    language: 'en',
    crop: 'Rice',
    symptoms: 'Yellowing leaves with brown spots',
  });

  const bnRes = prepareCropAssessRequest({
    crop: '  ধান  ',
    symptoms: '  পাতায় বাদামী দাগ ও শুকিয়ে যাচ্ছে  ',
    lang: 'bn',
  });
  assert.equal(bnRes.valid, true);
  assert.deepEqual(bnRes.payload, {
    language: 'bn',
    crop: 'ধান',
    symptoms: 'পাতায় বাদামী দাগ ও শুকিয়ে যাচ্ছে',
  });
});

// 2. Image payload normalization (data URI strip, image/jpg -> image/jpeg)
test('prepareCropAssessRequest normalizes image base64 and mime type', () => {
  const res = prepareCropAssessRequest({
    crop: 'Tomato',
    symptoms: '',
    image: {
      uri: 'file:///leaf.jpg',
      base64: 'data:image/jpeg;base64,SGVsbG8=',
      mime: 'image/jpg',
    },
    lang: 'en',
  });
  assert.equal(res.valid, true);
  assert.equal(res.payload.imageBase64, 'SGVsbG8=');
  assert.equal(res.payload.mediaType, 'image/jpeg');
});

// 3. Pre-submit validation failures (zero network calls)
test('prepareCropAssessRequest rejects empty symptoms without image and oversized inputs', () => {
  const emptySymptoms = prepareCropAssessRequest({
    crop: 'Rice',
    symptoms: '   ',
    image: null,
    lang: 'bn',
  });
  assert.equal(emptySymptoms.valid, false);
  assert.equal(emptySymptoms.payload, null);
  assert.equal(emptySymptoms.errors.symptoms, 'errCropSymptomsRequired');

  const tooLong = prepareCropAssessRequest({
    crop: 'Rice',
    symptoms: 'a'.repeat(MAX_CROP_TEXT_CHARS),
    lang: 'en',
  });
  assert.equal(tooLong.valid, false);
  assert.equal(tooLong.errors.symptoms, 'errCropTextTooLong');

  const oversizedBase64 = 'A'.repeat(Math.ceil(((MAX_CROP_IMAGE_BYTES + 1024) * 4) / 3));
  const tooLargeImg = prepareCropAssessRequest({
    image: { uri: 'file:///big.jpg', base64: oversizedBase64, mime: 'image/jpeg' },
    lang: 'en',
  });
  assert.equal(tooLargeImg.valid, false);
  assert.equal(tooLargeImg.errors.image, 'errCropImageTooLarge');

  const badMime = prepareCropAssessRequest({
    image: { uri: 'file:///doc.pdf', base64: 'SGVsbG8=', mime: 'application/pdf' },
    lang: 'en',
  });
  assert.equal(badMime.valid, false);
  assert.equal(badMime.errors.image, 'errCropImageType');
});

// 4. Error mapping for 401, 400, 413, 502, and offline/network
test('mapCropAssessError maps 401, 400, 413, 502, and offline errors to copy keys', () => {
  const e401 = mapCropAssessError({ error: { context: { status: 401 } }, data: { code: 'UNAUTHORIZED' } });
  assert.deepEqual(e401, { code: 'UNAUTHORIZED', copyKey: 'errCropAuth', retryable: false });

  const e400 = mapCropAssessError({ error: { context: { status: 400 } }, data: { code: 'INVALID_JSON' } });
  assert.deepEqual(e400, { code: 'INVALID_INPUT', copyKey: 'errCropInvalidInput', retryable: false });

  const e413 = mapCropAssessError({ status: 413 });
  assert.deepEqual(e413, { code: 'PAYLOAD_TOO_LARGE', copyKey: 'errCropImageTooLarge', retryable: false });

  const e502 = mapCropAssessError({ error: { context: { status: 502 } }, data: { code: 'AI_UPSTREAM_ERROR' } });
  assert.deepEqual(e502, { code: 'AI_SERVICE_ERROR', copyKey: 'errCropAiService', retryable: true });

  const offline = mapCropAssessError({
    error: { name: 'FunctionsFetchError', message: 'Network request failed: timeout at stack...' },
  });
  assert.deepEqual(offline, { code: 'NETWORK_ERROR', copyKey: 'errCropOffline', retryable: true });
  assert.equal(JSON.stringify(offline).includes('stack'), false);
});

// 5. Response normalization for valid bn/en responses
test('normalizeCropAssessResponse extracts structured fields and bilingual defaults', () => {
  const normalized = normalizeCropAssessResponse(
    {
      ok: true,
      data: {
        summary: 'ধানের পাতায় ব্লাস্ট রোগের লক্ষণ দেখা যাচ্ছে।',
        possibleCauses: ['ছত্রাকজনিত সংক্রমণ (Magnaporthe oryzae)', 'অতিরিক্ত আর্দ্রতা'],
        immediateActions: ['আক্রান্ত পাতা সরিয়ে ফেলুন', 'জমিতে পানি নিষ্কাশন ঠিক রাখুন'],
        severity: 'high',
        disclaimer: 'এটি প্রাথমিক পরামর্শ। প্রয়োজনে উপজেলা কৃষি কর্মকর্তার সাথে যোগাযোগ করুন।',
      },
      is_plant: true,
      crop: 'ধান',
      status: 'diseased',
      confidence: 88.4,
      see_expert: false,
    },
    'bn'
  );

  assert.equal(normalized.isPlant, true);
  assert.equal(normalized.crop, 'ধান');
  assert.equal(normalized.severity, 'high');
  assert.equal(normalized.severityCopyKey, 'sev_high');
  assert.equal(normalized.status, 'diseased');
  assert.equal(normalized.statusCopyKey, 'st_diseased');
  assert.equal(normalized.confidence, 88);
  assert.equal(normalized.seeExpert, true);
  assert.equal(normalized.possibleCauses.length, 2);
  assert.equal(normalized.immediateActions.length, 2);
});

// 6. Malformed / partial AI responses never throw
test('normalizeCropAssessResponse handles malformed, null, and partial responses safely', () => {
  for (const bad of [null, undefined, [], 'broken', 123]) {
    const res = normalizeCropAssessResponse(bad, 'en');
    assert.equal(res.isPlant, true);
    assert.equal(res.severity, 'medium');
    assert.equal(res.status, 'uncertain');
    assert.deepEqual(res.possibleCauses, []);
    assert.deepEqual(res.immediateActions, []);
    assert.ok(res.summary.length > 0);
    assert.ok(res.disclaimer.length > 0);
  }

  const partial = normalizeCropAssessResponse(
    {
      data: {
        summary: '  Leaf spots detected  ',
        severity: 'CRITICAL_UNKNOWN',
        possibleCauses: ['Fungal spores', 42, '   '],
      },
      treatment: ['Remove affected leaves'],
    },
    'en'
  );
  assert.equal(partial.summary, 'Leaf spots detected');
  assert.equal(partial.severity, 'medium');
  assert.deepEqual(partial.possibleCauses, ['Fungal spores']);
  assert.deepEqual(partial.immediateActions, ['Remove affected leaves']);
});

// 7. All helper copy keys exist in both en and bn
test('all crop assessment copy keys exist in both en and bn dictionaries', () => {
  const requiredKeys = [
    'cropNameLabel',
    'cropNamePlaceholder',
    'symptomsLabel',
    'symptomsPlaceholder',
    'removePhoto',
    'resSummary',
    'resPossibleCauses',
    'resImmediateActions',
    'resSeverity',
    'sev_low',
    'sev_medium',
    'sev_high',
    'errCropSymptomsRequired',
    'errCropTextTooLong',
    'errCropImageType',
    'errCropImageInvalid',
    'errCropImageTooLarge',
    'errCropAuth',
    'errCropInvalidInput',
    'errCropAiService',
    'errCropOffline',
    'retry',
  ];
  const enCopy = getCopy('en');
  const bnCopy = getCopy('bn');
  for (const key of requiredKeys) {
    assert.equal(typeof enCopy[key], 'string', `Missing en.${key}`);
    assert.ok(enCopy[key].length > 0, `Empty en.${key}`);
    assert.equal(typeof bnCopy[key], 'string', `Missing bn.${key}`);
    assert.ok(bnCopy[key].length > 0, `Empty bn.${key}`);
  }
});

const sampleViewModel = normalizeCropAssessResponse(
  {
    ok: true,
    data: {
      summary: 'ধানের পাতায় ব্লাস্ট রোগের প্রাথমিক লক্ষণ দেখা যাচ্ছে।',
      possibleCauses: ['ছত্রাকজনিত সংক্রমণ', 'অতিরিক্ত নাইট্রোজেন ও আর্দ্রতা'],
      immediateActions: ['আক্রান্ত পাতা পরিষ্কার করুন', 'সুষম সার ব্যবহার করুন'],
      severity: 'high',
      disclaimer: 'এই এআই মূল্যায়ন শুধুমাত্র প্রাথমিক দিকনির্দেশনার জন্য।',
    },
    is_plant: true,
    crop: 'ধান',
    status: 'diseased',
    confidence: 86,
  },
  'bn'
);

console.log(`\nALL ${passed} TESTS PASSED`);
console.log('SAMPLE_NORMALIZED_VIEW_MODEL:', JSON.stringify(sampleViewModel));
