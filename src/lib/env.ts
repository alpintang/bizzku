import { z } from 'zod';

const EnvSchema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  VITE_APP_ORIGIN: z.url().default('http://localhost:5173'),
});

const parsed = EnvSchema.safeParse(import.meta.env);

if (!parsed.success) {
  const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
  throw new Error(`Missing or invalid environment values: ${fields}. Copy .env.example to .env.`);
}

export const env = parsed.data;
