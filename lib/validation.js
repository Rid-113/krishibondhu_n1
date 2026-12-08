// Client-side validation. The database repeats the important checks (constraints),
// so these are for fast, friendly feedback only.
// Must remain 100% Expo Go / Metro bundler compatible (no Node-only imports).

const PRIVILEGED_PROFILE_KEYS = ['role', 'id', 'auth_email', 'created_at'];
const ALLOWED_CROP_LANGS = ['en', 'bn'];
const ALLOWED_IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i;

const MAX_EMAIL_LEN = 254;
const MAX_PASSWORD_LEN = 128;
const MAX_FULL_NAME_LEN = 100;
const MAX_DISTRICT_LEN = 100;
const NEWS_TITLE_MIN = 3;
const NEWS_TITLE_MAX = 150;
const NEWS_BODY_MIN = 3;
const NEWS_BODY_MAX = 5000;
const NEWS_MAX_IMAGES = 4;
const MAX_IMAGE_URL_LEN = 2048;
const MAX_BASE64_LEN = 10_000_000;

// Phone-only users get a hidden login email, because Supabase phone login needs a paid SMS provider.
const PHONE_EMAIL_DOMAIN = 'phone.krishibondhu.app';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Preserves Bangla/English Unicode (including যুক্তবর্ণ, ZWJ/ZWNJ) while trimming outer whitespace.
export const normalizeText = (v) => (typeof v === 'string' ? v.trim() : '');

export const isValidEmail = (v) => {
  if (typeof v !== 'string') return false;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > MAX_EMAIL_LEN) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
};

// Bangladeshi mobile: 01[3-9]XXXXXXXX, optional +88 / 88 prefix, spaces/hyphens allowed
export const normalizePhone = (v) => {
  if (typeof v !== 'string') return '';
  return v.replace(/[\s-]/g, '').replace(/^\+?88/, '');
};

export const isValidBDPhone = (v) => {
  if (typeof v !== 'string') return false;
  return /^(?:\+?88)?01[3-9]\d{8}$/.test(v.replace(/[\s-]/g, ''));
};

// 3-20 chars, ASCII letters/numbers/underscore, must start with a letter (matches schema.sql)
export const isValidUsername = (v) => {
  if (typeof v !== 'string') return false;
  return /^[a-zA-Z][a-zA-Z0-9_]{2,19}$/.test(v.trim());
};

export const normalizeUsername = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

// Never silently trims passwords: rejects non-strings, leading/trailing whitespace, or out-of-bounds length.
// Requires 8-128 chars, at least one ASCII letter and one digit.
export const isValidPassword = (v) => {
  if (typeof v !== 'string') return false;
  if (v !== v.trim()) return false;
  if (v.length < 8 || v.length > MAX_PASSWORD_LEN) return false;
  return /[A-Za-z]/.test(v) && /\d/.test(v);
};

// Turns the "email or phone" field into something we can store. Returns null if invalid.
export const parseContact = (raw) => {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!v) return null;
  if (v.includes('@')) {
    if (!isValidEmail(v)) return null;
    const email = v.toLowerCase();
    return { type: 'email', email, phone: null, authEmail: email };
  }
  if (isValidBDPhone(v)) {
    const phone = normalizePhone(v);
    return { type: 'phone', email: null, phone, authEmail: `${phone}@${PHONE_EMAIL_DOMAIN}` };
  }
  return null;
};

// Login field can be username, email or phone.
export const resolveIdentifier = (raw) => {
  if (typeof raw !== 'string') return '';
  const v = raw.trim();
  if (!v) return '';
  if (v.includes('@')) return v.toLowerCase();
  if (isValidBDPhone(v)) return normalizePhone(v);
  return v.toLowerCase();
};

const findPrivilegedKeys = (obj) =>
  isPlainObject(obj) ? PRIVILEGED_PROFILE_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(obj, k)) : [];

const isValidHttpUrl = (v) => {
  if (typeof v !== 'string') return false;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > MAX_IMAGE_URL_LEN || /\s/.test(trimmed)) return false;
  return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed);
};

export const validateSignUp = (input) => {
  if (!isPlainObject(input)) {
    return { valid: false, errors: { general: 'errGeneric' }, data: null, strippedFields: [] };
  }

  const strippedFields = findPrivilegedKeys(input);
  const errors = {};

  if (strippedFields.length > 0) {
    errors.general = 'errGeneric';
  }

  const uname = normalizeUsername(input.username);
  if (!isValidUsername(uname)) {
    errors.username = 'errUsername';
  }

  const fullName = normalizeText(input.full_name);
  if (!fullName || fullName.length > MAX_FULL_NAME_LEN) {
    errors.name = 'errName';
  }

  const district = normalizeText(input.district);
  if (district.length > MAX_DISTRICT_LEN) {
    errors.district = 'errGeneric';
  }

  let contactInfo = null;
  if (typeof input.contact === 'string') {
    contactInfo = parseContact(input.contact);
  } else {
    const email = isValidEmail(input.email) ? input.email.trim().toLowerCase() : null;
    const phone = isValidBDPhone(input.phone) ? normalizePhone(input.phone) : null;
    if (email || phone) {
      contactInfo = {
        type: email ? 'email' : 'phone',
        email,
        phone,
        authEmail: email || `${phone}@${PHONE_EMAIL_DOMAIN}`,
      };
    }
  }

  // Enforces schema.sql contact_present: email is not null or phone is not null
  if (!contactInfo || (!contactInfo.email && !contactInfo.phone)) {
    errors.contact = 'errId';
  }

  if (!isValidPassword(input.password)) {
    errors.pass = 'errPass';
  }

  if (Object.prototype.hasOwnProperty.call(input, 'confirm')) {
    if (typeof input.confirm !== 'string' || input.confirm !== input.password) {
      errors.match = 'errMatch';
    }
  }

  const valid = Object.keys(errors).length === 0;
  return {
    valid,
    errors,
    strippedFields,
    data: {
      username: uname,
      full_name: fullName,
      district,
      contact_email: contactInfo?.email ?? '',
      phone: contactInfo?.phone ?? '',
      authEmail: contactInfo?.authEmail ?? '',
    },
  };
};

export const validateLogin = (input) => {
  if (!isPlainObject(input)) {
    return { valid: false, errors: { general: 'errGeneric' }, data: null };
  }

  const errors = {};
  const rawId = input.loginId !== undefined ? input.loginId : input.identifier;
  const identifier = resolveIdentifier(rawId);
  if (!identifier) {
    errors.contact = 'errLoginId';
  }

  const password = input.password;
  if (typeof password !== 'string' || password.length === 0) {
    errors.pass = 'errPassRequired';
  } else if (password !== password.trim() || password.length > MAX_PASSWORD_LEN) {
    errors.pass = 'errPass';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: { identifier },
  };
};

export const validateProfileUpdate = (input) => {
  if (!isPlainObject(input)) {
    return { valid: false, errors: { general: 'errGeneric' }, data: null, strippedFields: [] };
  }

  const strippedFields = findPrivilegedKeys(input);
  const errors = {};

  if (strippedFields.length > 0) {
    errors.general = 'errGeneric';
  }

  const fullName = normalizeText(input.full_name);
  if (!fullName || fullName.length > MAX_FULL_NAME_LEN) {
    errors.name = 'errName';
  }

  let district = null;
  if (input.district !== undefined && input.district !== null) {
    if (typeof input.district !== 'string') {
      errors.district = 'errGeneric';
    } else {
      const trimmedDistrict = input.district.trim();
      if (trimmedDistrict.length > MAX_DISTRICT_LEN) {
        errors.district = 'errGeneric';
      } else {
        district = trimmedDistrict || null;
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    strippedFields,
    data: {
      full_name: fullName,
      district,
    },
  };
};

export const validateNews = (input) => {
  if (!isPlainObject(input)) {
    return { valid: false, errors: { news: 'errNews' }, data: null };
  }

  const errors = {};
  const title = normalizeText(input.title);
  const body = normalizeText(input.body);

  if (title.length < NEWS_TITLE_MIN || title.length > NEWS_TITLE_MAX) {
    errors.title = 'errNews';
  }
  if (body.length < NEWS_BODY_MIN || body.length > NEWS_BODY_MAX) {
    errors.body = 'errNews';
  }

  let imageUrls = [];
  if (input.image_urls !== undefined) {
    if (!Array.isArray(input.image_urls) || input.image_urls.length > NEWS_MAX_IMAGES) {
      errors.image_urls = 'errNews';
    } else {
      const normalizedUrls = [];
      for (const u of input.image_urls) {
        if (!isValidHttpUrl(u)) {
          errors.image_urls = 'errNews';
          break;
        }
        normalizedUrls.push(u.trim());
      }
      imageUrls = normalizedUrls;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: {
      title,
      body,
      image_urls: imageUrls,
    },
  };
};

export const validateCropAssess = (input) => {
  if (!isPlainObject(input)) {
    return { valid: false, errors: { scan: 'errScan' }, data: null };
  }

  const errors = {};
  const imageBase64 = typeof input.imageBase64 === 'string' ? input.imageBase64.trim() : '';
  const mediaType = typeof input.mediaType === 'string' ? input.mediaType.trim().toLowerCase() : '';
  const lang = typeof input.lang === 'string' ? input.lang.trim().toLowerCase() : '';

  if (!imageBase64 || imageBase64.length > MAX_BASE64_LEN || /\s/.test(imageBase64)) {
    errors.imageBase64 = 'errScan';
  }
  if (!ALLOWED_IMAGE_MIME_RE.test(mediaType)) {
    errors.mediaType = 'errScan';
  }
  if (!ALLOWED_CROP_LANGS.includes(lang)) {
    errors.lang = 'errScan';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    data: {
      imageBase64,
      mediaType,
      lang,
    },
  };
};
