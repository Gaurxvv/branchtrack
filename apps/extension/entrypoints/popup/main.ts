interface CapturedApplication {
  id: string;
  companyName: string;
  roleTitle: string;
  currentStatus: string;
}

const btn = document.getElementById('capture') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;

async function getApiCredentials(): Promise<{ baseUrl: string; ingestApiKey: string } | null> {
  const { apiBaseUrl, ingestApiKey } = await browser.storage.local.get([
    'apiBaseUrl',
    'ingestApiKey',
  ]);
  if (!apiBaseUrl || !ingestApiKey) return null;
  return {
    baseUrl: String(apiBaseUrl).replace(/\/$/, ''),
    ingestApiKey: String(ingestApiKey),
  };
}

btn.addEventListener('click', async () => {
  statusEl.textContent = 'Capturing page...';
  btn.disabled = true;

  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      statusEl.textContent = 'No active tab.';
      return;
    }

    const creds = await getApiCredentials();
    if (!creds) {
      statusEl.textContent = 'Configure API URL & Bearer key in Settings first.';
      return;
    }

    const snapshot = await browser.tabs.sendMessage(tab.id, { type: 'EXTRACT_JOB_SNAPSHOT' });
    const res = await fetch(`${creds.baseUrl}/api/ingest/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.ingestApiKey}`,
      },
      body: JSON.stringify(snapshot),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      statusEl.textContent = `Error: ${data.error ?? res.status}`;
      return;
    }

    const app = data.application as CapturedApplication | undefined;
    if (app) {
      statusEl.textContent = `${String(data.action ?? 'captured')}: ${app.companyName} — ${
        app.roleTitle
      } [${app.currentStatus}]`;
    } else {
      statusEl.textContent = `Result: ${data.action}`;
    }
  } catch (err) {
    statusEl.textContent = `Error: ${err instanceof Error ? err.message : 'Capture failed'}`;
  } finally {
    btn.disabled = false;
  }
});
