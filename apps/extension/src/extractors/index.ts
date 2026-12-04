import type { CapturePayload } from '@job-tracker/core';
import { extractAts } from './ats';
import { extractLinkedIn } from './linkedin';
import { extractUniversal } from './universal';
import { extractWellfound } from './wellfound';

/** Extracts a structured job page snapshot using site-specific extractors with universal fallback. */
export function extractPageSnapshot(doc: Document, url: string): CapturePayload {
  return (
    extractLinkedIn(doc, url) ??
    extractWellfound(doc, url) ??
    extractAts(doc, url) ??
    extractUniversal(doc, url)
  );
}
