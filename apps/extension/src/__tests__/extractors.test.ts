import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { extractPageSnapshot } from '../extractors';

describe('Firefox DOM extractors', () => {
  it('extracts LinkedIn job details from logged-in DOM', () => {
    const dom = new JSDOM(`
      <html>
        <head><title>Senior Frontend Engineer | Linear | LinkedIn</title></head>
        <body>
          <h1 class="job-details-jobs-unified-top-card__job-title">Senior Frontend Engineer</h1>
          <div class="job-details-jobs-unified-top-card__company-name"><a>Linear</a></div>
          <div class="jobs-description__content">Build fast issue tracking UI with React and TypeScript.</div>
        </body>
      </html>
    `);

    const snap = extractPageSnapshot(
      dom.window.document,
      'https://www.linkedin.com/jobs/view/4012345678/'
    );
    expect(snap.hints?.source).toBe('linkedin');
    expect(snap.hints?.companyName).toBe('Linear');
    expect(snap.hints?.roleTitle).toBe('Senior Frontend Engineer');
    expect(snap.rawText).toContain('Build fast issue tracking UI');
  });

  it('extracts Wellfound job details', () => {
    const dom = new JSDOM(`
      <html>
        <head><title>Founding Engineer - Acme AI | Wellfound</title></head>
        <body>
          <div data-test="StartupHeader"><a href="/company/acme">Acme AI</a></div>
          <h1>Founding Engineer</h1>
          <main>Join our small team building developer tools.</main>
        </body>
      </html>
    `);

    const snap = extractPageSnapshot(
      dom.window.document,
      'https://wellfound.com/jobs/2948123-founding-engineer'
    );
    expect(snap.hints?.source).toBe('wellfound');
    expect(snap.hints?.companyName).toBe('Acme AI');
    expect(snap.hints?.roleTitle).toBe('Founding Engineer');
    expect(snap.rawText).toContain('building developer tools');
  });

  it('extracts Greenhouse/Lever/Ashby ATS job details', () => {
    const dom = new JSDOM(`
      <html>
        <head>
          <title>Backend Engineer at Vercel</title>
          <meta property="og:site_name" content="Vercel" />
        </head>
        <body>
          <h1 class="app-title">Backend Engineer</h1>
          <div id="content">Scale edge compute and Postgres pipelines.</div>
        </body>
      </html>
    `);

    const snap = extractPageSnapshot(
      dom.window.document,
      'https://boards.greenhouse.io/vercel/jobs/12345'
    );
    expect(snap.hints?.source).toBe('company_site');
    expect(snap.hints?.companyName).toBe('Vercel');
    expect(snap.hints?.roleTitle).toBe('Backend Engineer');
    expect(snap.rawText).toContain('edge compute');
  });

  it('falls back to universal extractor on company career pages', () => {
    const dom = new JSDOM(`
      <html>
        <head>
          <title>Staff Engineer - Stripe</title>
          <meta property="og:site_name" content="Stripe" />
        </head>
        <body><main>Join Stripe core payments infrastructure team.</main></body>
      </html>
    `);

    const snap = extractPageSnapshot(dom.window.document, 'https://stripe.com/jobs/listing/staff/123');
    expect(snap.hints?.source).toBe('company_site');
    expect(snap.hints?.companyName).toBe('Stripe');
    expect(snap.rawText).toContain('core payments infrastructure');
  });
});
