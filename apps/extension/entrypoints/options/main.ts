const urlInput = document.getElementById('apiBaseUrl') as HTMLInputElement;
const keyInput = document.getElementById('ingestApiKey') as HTMLInputElement;
const saveBtn = document.getElementById('save') as HTMLButtonElement;
const savedEl = document.getElementById('saved') as HTMLDivElement;

browser.storage.local.get(['apiBaseUrl', 'ingestApiKey']).then((stored) => {
  if (stored.apiBaseUrl) urlInput.value = String(stored.apiBaseUrl);
  if (stored.ingestApiKey) keyInput.value = String(stored.ingestApiKey);
});

saveBtn.addEventListener('click', async () => {
  await browser.storage.local.set({
    apiBaseUrl: urlInput.value.trim(),
    ingestApiKey: keyInput.value.trim(),
  });
  savedEl.textContent = 'Saved.';
});
