import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * Multi-word token search helper: matches when every whitespace-separated
 * token in `query` appears anywhere across the provided `fields` (case-insensitive).
 */
export function matchesSearchQuery(
  query: string,
  fields: Array<string | undefined | null>
): boolean {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = fields
    .filter((f): f is string => typeof f === 'string' && f.length > 0)
    .join(' ')
    .toLowerCase();
  return tokens.every((tok) => haystack.includes(tok));
}
