/**
 * Formats string or Zod flattened API error objects into a readable single-line message.
 */
export function formatApiError(error: unknown, fallback = 'Request failed'): string {
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  if (error && typeof error === 'object') {
    const maybeZod = error as {
      formErrors?: unknown;
      fieldErrors?: Record<string, unknown>;
    };
    const parts: string[] = [];
    if (Array.isArray(maybeZod.formErrors)) {
      for (const msg of maybeZod.formErrors) {
        if (typeof msg === 'string' && msg.trim()) parts.push(msg);
      }
    }
    if (maybeZod.fieldErrors && typeof maybeZod.fieldErrors === 'object') {
      for (const [field, errs] of Object.entries(maybeZod.fieldErrors)) {
        if (Array.isArray(errs)) {
          const msgs = errs.filter(
            (m): m is string => typeof m === 'string' && m.trim().length > 0
          );
          if (msgs.length > 0) parts.push(`${field}: ${msgs.join(', ')}`);
        }
      }
    }
    if (parts.length > 0) return parts.join('; ');

    try {
      const serialized = JSON.stringify(error);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      return fallback;
    }
  }
  return fallback;
}
