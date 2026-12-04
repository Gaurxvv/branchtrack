import type { CapturePayload } from '@job-tracker/core';

export type PageExtractor = (doc: Document, url: string) => CapturePayload | null;
