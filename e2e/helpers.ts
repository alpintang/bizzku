import { readFileSync } from 'node:fs';
import { request } from '@playwright/test';

interface LocalEnv {
  url: string;
  secret: string;
}

/** Reads the local stack URL and secret key from `.env`. Test code only. */
export function localEnv(): LocalEnv {
  const text = readFileSync(new URL('../.env', import.meta.url), 'utf8');
  const values = new Map<string, string>();

  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match?.[1] && match[2] !== undefined) values.set(match[1], match[2]);
  }

  const url = values.get('SUPABASE_URL') ?? values.get('VITE_SUPABASE_URL') ?? '';
  const rawSecret = values.get('SUPABASE_SECRET_KEYS') ?? '';

  let secret = rawSecret;
  try {
    const parsed = JSON.parse(rawSecret) as Record<string, string>;
    secret = parsed.default ?? Object.values(parsed)[0] ?? '';
  } catch {
    // A plain key is already usable.
  }

  if (!url || !secret) {
    throw new Error('E2E needs SUPABASE_URL and SUPABASE_SECRET_KEYS in .env');
  }

  return { url, secret };
}

/**
 * Creates a confirmed user through the Admin API. The database trigger also
 * creates the business, because `business_name` is in the user metadata.
 */
export async function createOwner(
  email: string,
  password: string,
  businessName: string,
): Promise<void> {
  const { url, secret } = localEnv();
  const context = await request.newContext({
    baseURL: url,
    extraHTTPHeaders: { apikey: secret, Authorization: `Bearer ${secret}` },
  });

  const response = await context.post('/auth/v1/admin/users', {
    data: {
      email,
      password,
      email_confirm: true,
      user_metadata: { business_name: businessName },
    },
  });

  const body = await response.text();
  await context.dispose();

  if (!response.ok()) {
    throw new Error(`Could not create the test user: ${response.status()} ${body}`);
  }
}
