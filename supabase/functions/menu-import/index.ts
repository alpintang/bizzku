/**
 * Reads a photo of a printed menu and returns menu rows.
 *
 * The browser sends { business_id, image (base64), mime_type }. This function:
 *  1. checks the caller's Supabase token and owner role,
 *  2. takes one AI import from this month in the database (plan limit),
 *  3. asks Gemini to read the photo as JSON,
 *  4. gives the import back if Gemini fails,
 *  5. returns clean rows for the owner to confirm on the Menu screen.
 *
 * Nothing is written to the menu here. The owner reviews the rows first.
 *
 * Secrets: GEMINI_API_KEY, and optional GEMINI_MODEL (default gemini-3.5-flash-lite).
 * Docs: https://ai.google.dev/api/generate-content
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_BASE64 = 8_000_000; // about 6 MB of image
const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          name: { type: 'string' },
          price_rm: { type: 'number' },
          description: { type: ['string', 'null'] },
        },
        required: ['category', 'name', 'price_rm'],
      },
    },
  },
  required: ['items'],
};

const PROMPT = [
  'You read a photo of a printed food menu for a small Malaysian restaurant.',
  'Return every dish and drink you can see, grouped by the menu section it is printed under.',
  'Use the written name. Do not invent dishes, prices or descriptions.',
  'price_rm is the price in ringgit as a number, for example 6.50. If a price is unreadable, skip that row.',
  'description is one short line from the menu, or null.',
].join(' ');

interface ImportedItem {
  category: string;
  name: string;
  price_sen: number;
  description: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Turns whatever Gemini sent into rows the menu table can accept. */
function toRows(payload: unknown): ImportedItem[] {
  const items =
    payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)
      ? ((payload as { items: unknown[] }).items as unknown[])
      : [];

  const rows: ImportedItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;

    const name = clean(row.name, 120);
    const category = clean(row.category, 60) || 'Menu';
    const description = clean(row.description, 200) || null;
    const price = typeof row.price_rm === 'number' ? row.price_rm : Number(row.price_rm);

    if (!name || !Number.isFinite(price) || price < 0 || price > 10_000) continue;

    rows.push({ category, name, price_sen: Math.round(price * 100), description });
    if (rows.length >= 80) break;
  }
  return rows;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const geminiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
  const model = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';

  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return json({ error: 'Sign in first' }, 401);

  if (!geminiKey) {
    return json({ error: 'AI menu import is not set up on this server yet' }, 503);
  }

  let body: { business_id?: string; image?: string; mime_type?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return json({ error: 'Bad request body' }, 400);
  }

  const businessId = (body.business_id ?? '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(businessId)) {
    return json({ error: 'Unknown business' }, 400);
  }

  const image = (body.image ?? '').replace(/^data:[^,]*,/, '').trim();
  const mimeType = (body.mime_type ?? '').toLowerCase();
  if (!image) return json({ error: 'Add a photo of the menu' }, 400);
  if (image.length > MAX_BASE64)
    return json({ error: 'That photo is too big. Use one under 5 MB.' }, 413);
  if (!MIME_TYPES.includes(mimeType)) {
    return json({ error: 'Use a JPEG, PNG or WebP photo' }, 415);
  }

  const admin = createClient(supabaseUrl, serviceKey);

  const userResult = await admin.auth.getUser(token);
  const user = userResult.data.user;
  if (userResult.error || !user) {
    return json({ error: 'Your sign-in is out of date. Sign in again.' }, 401);
  }

  const owner = await admin
    .from('memberships')
    .select('id')
    .eq('business_id', businessId)
    .eq('user_id', user.id)
    .eq('role', 'owner')
    .eq('status', 'active')
    .maybeSingle();
  if (owner.error) return json({ error: owner.error.message }, 500);
  if (!owner.data) return json({ error: 'Only the owner can import a menu' }, 403);

  // Take the import before spending it, so two tabs cannot pass the limit.
  const reserved = await admin.rpc('reserve_ai_import', { p_business_id: businessId });
  if (reserved.error) {
    const message = reserved.error.message ?? '';
    const limitReached = message.includes('limit is used up');
    return json({ error: message }, limitReached ? 429 : 403);
  }
  const remaining = typeof reserved.data === 'number' ? reserved.data : 0;

  const refund = async () => {
    await admin.rpc('refund_ai_import', { p_business_id: businessId });
  };

  let response: Response;
  try {
    response = await fetch(`${GEMINI_URL}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': geminiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ inlineData: { mimeType, data: image } }, { text: PROMPT }],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseJsonSchema: SCHEMA,
        },
      }),
    });
  } catch {
    await refund();
    return json(
      { error: 'The AI reader did not answer. Check the connection and try again.' },
      502,
    );
  }

  if (!response.ok) {
    const text = await response.text();
    await refund();
    return json({ error: `The AI reader refused the photo: ${text.slice(0, 300)}` }, 502);
  }

  let payload: unknown;
  try {
    const answer = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (answer.candidates ?? [])
      .flatMap((candidate) => candidate.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    payload = JSON.parse(text);
  } catch {
    await refund();
    return json({ error: 'The AI reader sent an answer this app cannot read.' }, 502);
  }

  const items = toRows(payload);
  if (items.length === 0) {
    await refund();
    return json({ error: 'No menu rows were found in that photo.' }, 422);
  }

  return json({ items, remaining });
});
