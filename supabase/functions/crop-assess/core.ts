export type SupportedLanguage = 'en' | 'bn';
export type SeverityLevel = 'low' | 'medium' | 'high';
export type CropStatus = 'healthy' | 'diseased' | 'pest' | 'uncertain';

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = ['en', 'bn'];
export const ALLOWED_MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;
export type AllowedMediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

export const MAX_TEXT_CHARS = 2000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_BASE64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;
export const MIN_BASE64_CHARS = 100;

export interface ValidatedAssessInput {
  language: SupportedLanguage;
  crop: string;
  symptoms: string;
  imageBase64?: string;
  mediaType?: AllowedMediaType;
}

export interface AssessData {
  summary: string;
  possibleCauses: string[];
  immediateActions: string[];
  severity: SeverityLevel;
  disclaimer: string;
}

export interface LegacyCropFields {
  is_plant: boolean;
  crop: string;
  status: CropStatus;
  issue: string;
  confidence: number;
  symptoms: string[];
  treatment: string[];
  prevention: string[];
  see_expert: boolean;
}

export interface ValidationSuccess {
  ok: true;
  value: ValidatedAssessInput;
}

export interface ErrorResult {
  ok: false;
  status: number;
  code: string;
  error: string;
}

export type ValidationResult = ValidationSuccess | ErrorResult;

export interface ParseSuccess {
  ok: true;
  data: AssessData;
  legacy: LegacyCropFields;
}

export type ParseResult = ParseSuccess | ErrorResult;

const DEFAULT_DISCLAIMER: Record<SupportedLanguage, string> = {
  en: 'This AI assessment is for informational guidance only. Consult your local agriculture extension officer before applying chemical treatments.',
  bn: 'এই এআই মূল্যায়ন শুধুমাত্র প্রাথমিক দিকনির্দেশনার জন্য। রাসায়নিক ব্যবহারের আগে স্থানীয় কৃষি কর্মকর্তার পরামর্শ নিন।',
};

function sanitizeStringList(val: unknown, maxItems = 6): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

function estimateBase64DecodedBytes(b64: string): number {
  const len = b64.length;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((len * 3) / 4) - padding;
}

/**
 * Strictly validates and normalizes incoming request payloads.
 * Explicitly ignores any client-supplied `userId`, `role`, `systemPrompt`, etc.
 */
export function validateAssessPayload(rawBody: unknown): ValidationResult {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_BODY',
      error: 'Request body must be a JSON object',
    };
  }

  const body = rawBody as Record<string, unknown>;

  // Accept `language` (preferred) or `lang` (legacy CropAssessScreen.js)
  const rawLang = body.language !== undefined ? body.language : body.lang;
  if (typeof rawLang !== 'string' || !SUPPORTED_LANGUAGES.includes(rawLang as SupportedLanguage)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_LANGUAGE',
      error: 'language must be "en" or "bn"',
    };
  }
  const language = rawLang as SupportedLanguage;

  // Validate optional text fields (`crop`, `symptoms` / `symptom` / `description`)
  const rawCrop = body.crop;
  const rawSymptoms = body.symptoms ?? body.symptom ?? body.description;

  if (rawCrop !== undefined && typeof rawCrop !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_INPUT_TYPE',
      error: 'crop must be a string',
    };
  }
  if (rawSymptoms !== undefined && typeof rawSymptoms !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_INPUT_TYPE',
      error: 'symptoms must be a string',
    };
  }

  const crop = typeof rawCrop === 'string' ? rawCrop.trim() : '';
  const symptoms = typeof rawSymptoms === 'string' ? rawSymptoms.trim() : '';

  if (crop.length + symptoms.length > MAX_TEXT_CHARS) {
    return {
      ok: false,
      status: 400,
      code: 'INPUT_TOO_LONG',
      error: `Combined crop and symptoms input must not exceed ${MAX_TEXT_CHARS} characters`,
    };
  }

  // Validate optional imageBase64 payload
  let imageBase64: string | undefined;
  let mediaType: AllowedMediaType | undefined;

  if (body.imageBase64 !== undefined) {
    if (typeof body.imageBase64 !== 'string') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_IMAGE',
        error: 'imageBase64 must be a string',
      };
    }

    const stripped = body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (stripped.length < MIN_BASE64_CHARS) {
      return {
        ok: false,
        status: 400,
        code: 'IMAGE_TOO_SMALL',
        error: 'Image payload is missing or too small',
      };
    }

    if (
      stripped.length > MAX_BASE64_CHARS ||
      estimateBase64DecodedBytes(stripped) > MAX_IMAGE_BYTES
    ) {
      return {
        ok: false,
        status: 400,
        code: 'PAYLOAD_TOO_LARGE',
        error: 'Image payload exceeds 5 MB limit',
      };
    }

    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_IMAGE_BASE64',
        error: 'imageBase64 is not valid base64',
      };
    }

    imageBase64 = stripped;
    mediaType =
      typeof body.mediaType === 'string' &&
      ALLOWED_MEDIA_TYPES.includes(body.mediaType as AllowedMediaType)
        ? (body.mediaType as AllowedMediaType)
        : 'image/jpeg';
  }

  const hasText = crop.length > 0 || symptoms.length > 0;
  if (!hasText && !imageBase64) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_INPUT',
      error: 'Provide non-empty crop/symptoms text or an imageBase64 payload',
    };
  }

  return {
    ok: true,
    value: {
      language,
      crop,
      symptoms,
      ...(imageBase64 ? { imageBase64, mediaType } : {}),
    },
  };
}

export interface AnthropicPromptPayload {
  system: string;
  messages: Array<{
    role: 'user';
    content: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; source: { type: 'base64'; media_type: AllowedMediaType; data: string } }
    >;
  }>;
}

/**
 * Builds a hardened Anthropic Messages API prompt from validated input only.
 * User-supplied text is isolated in the user message, never interpolated into `system`.
 */
export function buildAnthropicPrompt(input: ValidatedAssessInput): AnthropicPromptPayload {
  const languageLabel = input.language === 'bn' ? 'Bangla (বাংলা)' : 'English';

  const system = `You are an agronomy assistant for smallholder farmers in Bangladesh.
Analyze the provided crop details and/or crop photo and reply with ONE valid JSON object only (no markdown fences, no extra prose) in this exact shape:
{
  "summary": string,
  "possibleCauses": string[],
  "immediateActions": string[],
  "severity": "low" | "medium" | "high",
  "disclaimer": string,
  "is_plant": boolean,
  "crop": string,
  "status": "healthy" | "diseased" | "pest" | "uncertain",
  "issue": string,
  "confidence": number,
  "symptoms": string[],
  "treatment": string[],
  "prevention": string[],
  "see_expert": boolean
}
Rules:
- If an image is provided and is not a plant or crop, set "is_plant" to false and "status" to "uncertain".
- If the symptoms or photo are unclear, use status "uncertain" and severity "medium", and state uncertainty honestly.
- Prefer cultural, organic, and integrated pest management steps first. Never give exact chemical doses; advise following the product label and consulting a local agriculture officer.
- Keep list fields to 3-5 short, practical items.
- Write all human-readable text values in ${languageLabel}. Keep enum keys ("severity", "status") in English.`;

  const content: AnthropicPromptPayload['messages'][0]['content'] = [];

  if (input.imageBase64 && input.mediaType) {
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: input.mediaType,
        data: input.imageBase64,
      },
    });
  }

  const textParts: string[] = ['Assess this crop issue based on the following farmer input:'];
  if (input.crop) textParts.push(`Crop: ${input.crop}`);
  if (input.symptoms) textParts.push(`Symptoms: ${input.symptoms}`);
  if (!input.crop && !input.symptoms) textParts.push('Please assess the attached crop photo.');

  content.push({
    type: 'text',
    text: textParts.join('\n'),
  });

  return {
    system,
    messages: [{ role: 'user', content }],
  };
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch) {
    return fencedMatch[1].trim();
  }
  return trimmed.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
}

function extractJsonObject(text: string): unknown {
  const cleaned = stripMarkdownFences(text);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('No JSON object found');
  }
}

function normalizeSeverity(raw: unknown, status: CropStatus, seeExpert: boolean): SeverityLevel {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'low' || lower === 'medium' || lower === 'high') {
      return lower;
    }
  }
  if (seeExpert) return 'high';
  if (status === 'healthy') return 'low';
  return 'medium';
}

function normalizeStatus(raw: unknown, severity: SeverityLevel): CropStatus {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'healthy' || lower === 'diseased' || lower === 'pest' || lower === 'uncertain') {
      return lower;
    }
  }
  return severity === 'low' ? 'healthy' : 'uncertain';
}

/**
 * Parses and normalizes the Anthropic response text into a guaranteed schema.
 * Returns a controlled 502 error result if the AI output is broken or unparseable.
 */
export function parseAssessResponse(rawText: string, language: SupportedLanguage): ParseResult {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      ok: false,
      status: 502,
      code: 'EMPTY_AI_RESPONSE',
      error: 'AI service returned an empty response',
    };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = extractJsonObject(rawText);
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'INVALID_AI_JSON',
      error: 'AI service returned malformed JSON',
    };
  }

  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    return {
      ok: false,
      status: 502,
      code: 'INVALID_AI_SCHEMA',
      error: 'AI response was not a JSON object',
    };
  }

  const obj = parsedRaw as Record<string, unknown>;

  const isPlant = typeof obj.is_plant === 'boolean' ? obj.is_plant : true;
  const crop = typeof obj.crop === 'string' ? obj.crop.trim() : '';
  const issue = typeof obj.issue === 'string' ? obj.issue.trim() : '';
  const seeExpert = typeof obj.see_expert === 'boolean' ? obj.see_expert : false;

  const rawSummary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  const summary =
    rawSummary ||
    issue ||
    (language === 'bn'
      ? 'ফসলের প্রাথমিক মূল্যায়ন সম্পন্ন হয়েছে।'
      : 'Initial crop assessment completed.');

  const symptoms = sanitizeStringList(obj.symptoms);
  const treatment = sanitizeStringList(obj.treatment);
  const prevention = sanitizeStringList(obj.prevention);

  const possibleCausesRaw = sanitizeStringList(obj.possibleCauses);
  const possibleCauses = possibleCausesRaw.length > 0 ? possibleCausesRaw : symptoms;

  const immediateActionsRaw = sanitizeStringList(obj.immediateActions);
  const immediateActions =
    immediateActionsRaw.length > 0
      ? immediateActionsRaw
      : treatment.length > 0
        ? treatment
        : prevention;

  const preliminaryStatus = normalizeStatus(obj.status, 'medium');
  const severity = normalizeSeverity(obj.severity, preliminaryStatus, seeExpert);
  const status = normalizeStatus(obj.status, severity);

  const rawConfidence = typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
    ? Math.min(100, Math.max(0, Math.round(obj.confidence)))
    : 70;

  const rawDisclaimer = typeof obj.disclaimer === 'string' ? obj.disclaimer.trim() : '';
  const disclaimer = rawDisclaimer || DEFAULT_DISCLAIMER[language];

  return {
    ok: true,
    data: {
      summary,
      possibleCauses,
      immediateActions,
      severity,
      disclaimer,
    },
    legacy: {
      is_plant: isPlant,
      crop,
      status,
      issue: issue || summary,
      confidence: rawConfidence,
      symptoms: symptoms.length > 0 ? symptoms : possibleCauses,
      treatment: treatment.length > 0 ? treatment : immediateActions,
      prevention,
      see_expert: seeExpert || severity === 'high',
    },
  };
}
