import { identifyEnvironment } from './EnvironmentIdentification';

/** Test-only preflight. Never use this to block normal production application use. */
export function assertE2eEnvironment(url: unknown, publishableKey: unknown): void {
  if (identifyEnvironment(url) !== 'DEV') {
    throw new Error('E2E blocked: the Supabase target must be the approved DEV project.');
  }
  if (typeof publishableKey !== 'string' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey.trim())) {
    throw new Error('E2E blocked: a valid-format DEV publishable key is required.');
  }
}

/** For outgoing Supabase test requests, not general browser navigation. */
export function assertE2eSupabaseRequestUrl(value: unknown): void {
  // Require the literal approved HTTPS authority before parsing/normalization.
  if (typeof value !== 'string' || !/^https:\/\/dlxcwkeroaaksuawrnyy\.supabase\.co(?:[/?#]|$)/i.test(value)) {
    throw new Error('E2E blocked: outgoing Supabase request is not targeting DEV.');
  }
  try {
    const url = new URL(value);
    if (identifyEnvironment(url.origin) === 'DEV' && !url.username && !url.password) return;
  } catch { /* Fail closed. */ }
  throw new Error('E2E blocked: outgoing Supabase request is not targeting DEV.');
}
