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

/**
 * Verifies Google OAuth sign-in requires a verified email matching `ALLOWED_OWNER_EMAIL`.
 */
export function canOwnerSignIn({
  email,
  emailVerified,
  allowedEmail,
}: {
  email: string | null | undefined;
  emailVerified: unknown;
  allowedEmail: string | undefined;
}): boolean {
  if (emailVerified !== true) return false;
  return isAllowedOwnerEmail(email, allowedEmail);
}
