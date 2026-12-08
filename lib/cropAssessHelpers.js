// Pure request preparation, error mapping, and response normalization for CropAssessScreen.
// Must remain 100% Expo Go / Metro bundler compatible (zero Node-only imports).

import { normalizeText, validateCropAssess } from './validation.js';

export const MAX_CROP_TEXT_CHARS = 2000;
export const MAX_CROP_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CROP_BASE64_CHARS = Math.ceil((MAX_CROP_IMAGE_BYTES * 4) / 3) + 4;

const VALID_SEVERITIES = ['low', 'medium', 'high'];
const VALID_STATUSES = ['healthy', 'diseased', 'pest', 'uncertain'];

const DEFAULT_SUMMARY = {
  en: 'Initial crop assessment completed.',
  bn: 'ফসলের প্রাথমিক মূল্যায়ন সম্পন্ন হয়েছে।',
};

const DEFAULT_DISCLAIMER = {
  en: 'This AI assessment is for informational guidance only. Consult your local agriculture extension officer before applying chemical treatments.',
  bn: 'এই এআই মূল্যায়ন শুধুমাত্র প্রাথমিক দিকনির্দেশনার জন্য। রাসায়নিক ব্যবহারের আগে স্থানীয় কৃষি কর্মকর্তার পরামর্শ নিন।',
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const sanitizeStringArray = (val, maxItems = 6) => {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
};

const stripDataUriPrefix = (b64) =>
  typeof b64 === 'string' ? b64.replace(/^data:[^;]+;base64,/i, '').trim() : '';

const estimateBase64DecodedBytes = (b64) => {
  const len = b64.length;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((len * 3) / 4) - padding;
};

const normalizeLanguage = (lang) => (lang === 'bn' ? 'bn' : 'en');

/**
 * Validates and prepares the `crop-assess` Edge Function payload.
 * Returns { valid: false, errors, payload: null } with copy.js keys when invalid.
 */
export function prepareCropAssessRequest({ crop = '', symptoms = '', image = null, lang = 'en' } = {}) {
  const errors = {};
  const rawLang = typeof lang === 'string' ? lang.trim().toLowerCase() : '';
  if (rawLang !== 'en' && rawLang !== 'bn') {
    errors.general = 'errScan';
  }
  const language = normalizeLanguage(rawLang);

  const cleanCrop = normalizeText(crop);
  const cleanSymptoms = normalizeText(symptoms);

  if (cleanCrop.length + cleanSymptoms.length > MAX_CROP_TEXT_CHARS) {
    errors.symptoms = 'errCropTextTooLong';
  }

  let imageBase64 = '';
  let mediaType = '';
  const hasImageInput = Boolean(image && (image.base64 || image.uri));

  if (hasImageInput) {
    imageBase64 = stripDataUriPrefix(image.base64);
    const rawMime = typeof image.mime === 'string' ? image.mime.trim().toLowerCase() : 'image/jpeg';
    mediaType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

    const imgCheck = validateCropAssess({
      imageBase64,
      mediaType,
      lang: language,
    });

    if (!imgCheck.valid) {
      if (imgCheck.errors.mediaType) {
        errors.image = 'errCropImageType';
      } else {
        errors.image = 'errCropImageInvalid';
      }
    } else if (
      imageBase64.length > MAX_CROP_BASE64_CHARS ||
      estimateBase64DecodedBytes(imageBase64) > MAX_CROP_IMAGE_BYTES
    ) {
      errors.image = 'errCropImageTooLarge';
    }
  }

  if (!hasImageInput && cleanSymptoms.length === 0) {
    errors.symptoms = 'errCropSymptomsRequired';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, payload: null };
  }

  return {
    valid: true,
    errors: {},
    payload: {
      language,
      crop: cleanCrop,
      symptoms: cleanSymptoms,
      ...(hasImageInput ? { imageBase64, mediaType } : {}),
    },
  };
}

/**
 * Extracts HTTP status safely from Supabase Functions errors or explicit status.
 */
export function extractErrorStatus(error, explicitStatus) {
  if (typeof explicitStatus === 'number' && Number.isFinite(explicitStatus)) {
    return explicitStatus;
  }
  if (typeof error?.status === 'number' && Number.isFinite(error.status)) {
    return error.status;
  }
  if (typeof error?.context?.status === 'number' && Number.isFinite(error.context.status)) {
    return error.context.status;
  }
  return null;
}

/**
 * Maps Edge Function HTTP/network errors to localized copy.js keys.
 * Never exposes raw exception messages or stack traces.
 */
export function mapCropAssessError({ error = null, data = null, status = null } = {}) {
  const httpStatus = extractErrorStatus(error, status);
  const serverCode =
    typeof data?.code === 'string'
      ? data.code.trim().toUpperCase()
      : typeof error?.code === 'string'
        ? error.code.trim().toUpperCase()
        : '';

  if (httpStatus === 401 || serverCode === 'UNAUTHORIZED') {
    return { code: 'UNAUTHORIZED', copyKey: 'errCropAuth', retryable: false };
  }

  if (httpStatus === 413 || serverCode === 'PAYLOAD_TOO_LARGE') {
    return { code: 'PAYLOAD_TOO_LARGE', copyKey: 'errCropImageTooLarge', retryable: false };
  }

  if (
    httpStatus === 400 ||
    [
      'INVALID_JSON',
      'INVALID_BODY',
      'INVALID_LANGUAGE',
      'INVALID_INPUT_TYPE',
      'INPUT_TOO_LONG',
      'INVALID_IMAGE',
      'IMAGE_TOO_SMALL',
      'INVALID_IMAGE_BASE64',
      'MISSING_INPUT',
    ].includes(serverCode)
  ) {
    return { code: 'INVALID_INPUT', copyKey: 'errCropInvalidInput', retryable: false };
  }

  if (
    httpStatus === 502 ||
    (httpStatus !== null && httpStatus >= 500) ||
    [
      'AI_SERVICE_UNAVAILABLE',
      'AI_UPSTREAM_ERROR',
      'INVALID_AI_ENVELOPE',
      'EMPTY_AI_RESPONSE',
      'INVALID_AI_JSON',
      'INVALID_AI_SCHEMA',
      'ASSESSMENT_FAILED',
    ].includes(serverCode)
  ) {
    return { code: 'AI_SERVICE_ERROR', copyKey: 'errCropAiService', retryable: true };
  }

  const errName = typeof error?.name === 'string' ? error.name : '';
  const errMsg = typeof error?.message === 'string' ? error.message : '';
  if (
    errName === 'FunctionsFetchError' ||
    /network|fetch|offline|timeout|timed out|internet|connection|failed to send/i.test(errMsg)
  ) {
    return { code: 'NETWORK_ERROR', copyKey: 'errCropOffline', retryable: true };
  }

  return { code: 'UNKNOWN_ERROR', copyKey: 'errScan', retryable: true };
}

/**
 * Normalizes Edge Function assessment responses (new `data` schema or legacy/partial shapes)
 * into a safe UI view-model that never throws on missing/unexpected fields.
 */
export function normalizeCropAssessResponse(rawResponse, lang = 'en') {
  const language = normalizeLanguage(lang);
  const root = isPlainObject(rawResponse) ? rawResponse : {};
  const data = isPlainObject(root.data) ? root.data : root;

  const isPlant =
    typeof root.is_plant === 'boolean'
      ? root.is_plant
      : typeof data.is_plant === 'boolean'
        ? data.is_plant
        : true;

  const crop = normalizeText(root.crop ?? data.crop);
  const issue = normalizeText(root.issue ?? data.issue);
  const rawSummary = normalizeText(data.summary);
  const summary = rawSummary || issue || DEFAULT_SUMMARY[language];

  const legacySymptoms = sanitizeStringArray(root.symptoms);
  const legacyTreatment = sanitizeStringArray(root.treatment);
  const legacyPrevention = sanitizeStringArray(root.prevention);

  const rawCauses = sanitizeStringArray(data.possibleCauses);
  const possibleCauses = rawCauses.length > 0 ? rawCauses : legacySymptoms;

  const rawActions = sanitizeStringArray(data.immediateActions);
  const immediateActions =
    rawActions.length > 0
      ? rawActions
      : legacyTreatment.length > 0
        ? legacyTreatment
        : legacyPrevention;

  const seeExpertFlag = Boolean(root.see_expert ?? data.see_expert);

  const rawStatus = typeof root.status === 'string' ? root.status.trim().toLowerCase() : '';
  const status = VALID_STATUSES.includes(rawStatus) ? rawStatus : 'uncertain';

  const rawSeverity = typeof data.severity === 'string' ? data.severity.trim().toLowerCase() : '';
  let severity = 'medium';
  if (VALID_SEVERITIES.includes(rawSeverity)) {
    severity = rawSeverity;
  } else if (seeExpertFlag) {
    severity = 'high';
  } else if (status === 'healthy') {
    severity = 'low';
  }

  const rawConfidence = root.confidence ?? data.confidence;
  const confidence =
    typeof rawConfidence === 'number' && Number.isFinite(rawConfidence)
      ? Math.min(100, Math.max(0, Math.round(rawConfidence)))
      : null;

  const disclaimer = normalizeText(data.disclaimer) || DEFAULT_DISCLAIMER[language];

  return {
    isPlant,
    crop,
    summary,
    possibleCauses,
    immediateActions,
    severity,
    severityCopyKey: `sev_${severity}`,
    status,
    statusCopyKey: `st_${status}`,
    confidence,
    seeExpert: seeExpertFlag || severity === 'high',
    disclaimer,
  };
}
