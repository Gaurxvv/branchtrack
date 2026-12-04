import { extractPageSnapshot } from '../src/extractors';

export default defineContentScript({
  matches: ['<all_urls>'],
  main() {
    browser.runtime.onMessage.addListener((msg: unknown) => {
      if (
        typeof msg === 'object' &&
        msg !== null &&
        'type' in msg &&
        msg.type === 'EXTRACT_JOB_SNAPSHOT'
      ) {
        return Promise.resolve(extractPageSnapshot(document, window.location.href));
      }
    });
  },
});
