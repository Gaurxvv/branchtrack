/**
 * Returns true only when `email` and `allowedEmail` are both non-empty and match
 * case-insensitively after trimming whitespace.
 */
export function isAllowedOwnerEmail(
  email: string | null | undefined,
  allowedEmail: string | undefined
): boolean {
  const normalizedEmail = email?.trim().toLowerCase();
  const normalizedAllowed = allowedEmail?.trim().toLowerCase();
  if (!normalizedEmail || !normalizedAllowed) return false;
  return normalizedEmail === normalizedAllowed;
}
