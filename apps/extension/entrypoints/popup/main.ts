import {
  ApplicationStatusSchema,
  RoleCategorySchema,
  type ApplicationStatus,
  type RoleCategory,
} from '@job-tracker/core';

interface CapturedApplication {
  id: string;
  companyName: string;
  roleTitle: string;
  roleCategory: RoleCategory;
  currentStatus: ApplicationStatus;
}

const btn = document.getElementById('capture') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;
const editControlsEl = document.getElementById('edit-controls') as HTMLDivElement;
const roleCategorySelect = document.getElementById('roleCategory') as HTMLSelectElement;
const currentStatusSelect = document.getElementById('currentStatus') as HTMLSelectElement;
const patchStatusEl = document.getElementById('patch-status') as HTMLDivElement;

const OPTION_LABELS: Record<string, string> = {
  ai_ml: 'AI / ML',
};

function formatOptionLabel(value: string): string {
  if (OPTION_LABELS[value]) return OPTION_LABELS[value];
  return value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

function populateSelect(select: HTMLSelectElement, options: readonly string[]): void {
  select.innerHTML = '';
  for (const value of options) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = formatOptionLabel(value);
    select.appendChild(option);
  }
}

populateSelect(roleCategorySelect, RoleCategorySchema.options);
populateSelect(currentStatusSelect, ApplicationStatusSchema.options);

let activeApp: CapturedApplication | null = null;
let lastAction = '';

function renderCaptureSummary(): void {
  if (!activeApp) return;
  statusEl.textContent = `${lastAction}: ${activeApp.companyName} — ${activeApp.roleTitle} [${activeApp.currentStatus}]`;
}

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

async function patchApplication(
  patch: Partial<Pick<CapturedApplication, 'roleCategory' | 'currentStatus'>>
): Promise<void> {
  if (!activeApp) return;
  const creds = await getApiCredentials();
  if (!creds) {
    patchStatusEl.style.color = '#f87171';
    patchStatusEl.textContent = 'Configure API URL & Bearer key in Settings first.';
    return;
  }

  patchStatusEl.style.color = '#a1a1aa';
  patchStatusEl.textContent = 'Saving update...';

  try {
    const res = await fetch(`${creds.baseUrl}/api/applications/${activeApp.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.ingestApiKey}`,
      },
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      roleCategorySelect.value = activeApp.roleCategory;
      currentStatusSelect.value = activeApp.currentStatus;
      patchStatusEl.style.color = '#f87171';
      patchStatusEl.textContent = `Update failed: ${
        typeof data?.error === 'string' ? data.error : res.status
      }`;
      return;
    }

    if (data?.application) {
      activeApp = {
        ...activeApp,
        roleCategory: data.application.roleCategory ?? activeApp.roleCategory,
        currentStatus: data.application.currentStatus ?? activeApp.currentStatus,
      };
      roleCategorySelect.value = activeApp.roleCategory;
      currentStatusSelect.value = activeApp.currentStatus;
      renderCaptureSummary();
    }

    const updatedLabel = patch.roleCategory
      ? `category to ${formatOptionLabel(patch.roleCategory)}`
      : `status to ${formatOptionLabel(patch.currentStatus ?? '')}`;
    patchStatusEl.style.color = '#10b981';
    patchStatusEl.textContent = `Updated ${updatedLabel}.`;
  } catch (err) {
    roleCategorySelect.value = activeApp.roleCategory;
    currentStatusSelect.value = activeApp.currentStatus;
    patchStatusEl.style.color = '#f87171';
    patchStatusEl.textContent = `Update failed: ${err instanceof Error ? err.message : 'Network error'}`;
  }
}

roleCategorySelect.addEventListener('change', () => {
  void patchApplication({ roleCategory: roleCategorySelect.value as RoleCategory });
});

currentStatusSelect.addEventListener('change', () => {
  void patchApplication({ currentStatus: currentStatusSelect.value as ApplicationStatus });
});

btn.addEventListener('click', async () => {
  activeApp = null;
  lastAction = '';
  editControlsEl.style.display = 'none';
  patchStatusEl.textContent = '';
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
      activeApp = app;
      lastAction = String(data.action ?? 'captured');
      renderCaptureSummary();
      roleCategorySelect.value = app.roleCategory;
      currentStatusSelect.value = app.currentStatus;
      editControlsEl.style.display = 'block';
    } else {
      statusEl.textContent = `Result: ${data.action}`;
    }
  } catch (err) {
    statusEl.textContent = `Error: ${err instanceof Error ? err.message : 'Capture failed'}`;
  } finally {
    btn.disabled = false;
  }
});
