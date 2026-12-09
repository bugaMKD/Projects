export type PspEnvironment = 'DEV' | 'PROD' | 'UNKNOWN';

/** Identify the configured Supabase project; never infer it from the hosting URL. */
export function identifyEnvironment(value: unknown): PspEnvironment {
  if (typeof value !== 'string') return 'UNKNOWN';
  const url = value.trim();
  if (/^https:\/\/dlxcwkeroaaksuawrnyy\.supabase\.co\/?$/i.test(url)) return 'DEV';
  if (/^https:\/\/wfhjdbhuxhinbqdowwav\.supabase\.co\/?$/i.test(url)) return 'PROD';
  return 'UNKNOWN';
}
