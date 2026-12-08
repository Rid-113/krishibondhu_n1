// Supabase Edge Function: AI crop assessment.
// Deploy:  npx supabase functions deploy crop-assess
// Secret:  npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
// The AI key lives only here (server side). The app never sees it.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  MAX_IMAGE_BYTES,
  buildAnthropicPrompt,
  parseAssessResponse,
  validateAssessPayload,
} from './core.ts';

const MODEL = 'claude-sonnet-5-5'; // change if Anthropic publishes a newer vision-capable model name
const MAX_REQUEST_BYTES = MAX_IMAGE_BYTES + 64 * 1024; // 5 MB image + JSON/text envelope

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function errorResponse(status: number, code: string, error: string): Response {
  return jsonResponse({ ok: false, code, error }, status);
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.get('Authorization') ?? req.headers.get('authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1].trim() : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported');
  }

  try {
    // 1) Strict JWT auth check before any payload parsing or Anthropic call
    const token = extractBearerToken(req);
    if (!token) {
      return errorResponse(401, 'UNAUTHORIZED', 'Missing or invalid Authorization header');
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !supabaseAnonKey) {
      console.error('Missing SUPABASE_URL or SUPABASE_ANON_KEY environment variables');
      return errorResponse(500, 'SERVER_MISCONFIGURED', 'Authentication service unavailable');
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser(token);

    if (authErr || !user?.id) {
      return errorResponse(401, 'UNAUTHORIZED', 'Unauthorized');
    }

    // Caller identity comes strictly from the verified JWT (`user.id`), never from request body.
    const verifiedUserId = user.id;

    // 2) Reject oversized HTTP request bodies before JSON parsing
    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
        return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds 5 MB limit');
      }
    }

    const rawBytes = new Uint8Array(await req.arrayBuffer());
    if (rawBytes.byteLength > MAX_REQUEST_BYTES) {
      return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds 5 MB limit');
    }

    let rawBody: unknown;
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
      rawBody = JSON.parse(decoded);
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Malformed JSON request body');
    }

    // 3) Validate request body strictly
    const validated = validateAssessPayload(rawBody);
    if (!validated.ok) {
      return errorResponse(validated.status, validated.code, validated.error);
    }

    // 4) Ensure Anthropic API key is configured server-side
    const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!anthropicKey) {
      console.error('ANTHROPIC_API_KEY is not configured');
      return errorResponse(502, 'AI_SERVICE_UNAVAILABLE', 'AI service is temporarily unavailable');
    }

    const prompt = buildAnthropicPrompt(validated.value);

    // 5) Call Anthropic Messages API
    const aiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': anthropicKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1200,
        system: prompt.system,
        messages: prompt.messages,
      }),
    });

    if (!aiRes.ok) {
      // Log only status/user id server-side; never return upstream Anthropic errors or keys
      console.error('Anthropic upstream error', { status: aiRes.status, userId: verifiedUserId });
      return errorResponse(502, 'AI_UPSTREAM_ERROR', 'AI service failed to process assessment');
    }

    let aiOut: unknown;
    try {
      aiOut = await aiRes.json();
    } catch {
      console.error('Anthropic returned non-JSON envelope', { userId: verifiedUserId });
      return errorResponse(502, 'INVALID_AI_ENVELOPE', 'AI service returned an invalid response');
    }

    const contentBlocks =
      aiOut && typeof aiOut === 'object' && Array.isArray((aiOut as { content?: unknown }).content)
        ? (aiOut as { content: Array<{ type?: unknown; text?: unknown }> }).content
        : [];

    const text = contentBlocks
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text as string)
      .join('');

    const parsed = parseAssessResponse(text, validated.value.language);
    if (!parsed.ok) {
      console.error('Anthropic response parse failure', {
        code: parsed.code,
        userId: verifiedUserId,
      });
      return errorResponse(parsed.status, parsed.code, parsed.error);
    }

    // Return both the guaranteed `{ ok: true, data }` schema and top-level legacy fields
    // expected by `screens/CropAssessScreen.js`.
    return jsonResponse({
      ok: true,
      data: parsed.data,
      ...parsed.legacy,
    });
  } catch (err) {
    console.error('Unexpected crop-assess failure', err instanceof Error ? err.message : 'unknown');
    return errorResponse(502, 'ASSESSMENT_FAILED', 'Failed to complete crop assessment');
  }
});
