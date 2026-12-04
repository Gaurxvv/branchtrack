export default defineBackground(() => {
  browser.commands.onCommand.addListener(async (command) => {
    if (command !== 'capture-job') return;
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;
      const snapshot = await browser.tabs.sendMessage(tab.id, { type: 'EXTRACT_JOB_SNAPSHOT' });
      const { apiBaseUrl, ingestApiKey } = await browser.storage.local.get([
        'apiBaseUrl',
        'ingestApiKey',
      ]);
      if (!apiBaseUrl || !ingestApiKey) return;
      const res = await fetch(`${String(apiBaseUrl).replace(/\/$/, '')}/api/ingest/capture`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ingestApiKey}`,
        },
        body: JSON.stringify(snapshot),
      });
      if (!res.ok) {
        console.warn('[BranchTrack] Shortcut capture returned status', res.status);
      }
    } catch (err) {
      console.error('[BranchTrack] Failed to capture job via shortcut:', err);
    }
  });
});
