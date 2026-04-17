const keepNewestInput = document.getElementById('keepNewest');
const deleteLimitInput = document.getElementById('deleteLimit');
const confirmDeleteInput = document.getElementById('confirmDelete');
const previewButton = document.getElementById('previewButton');
const deleteButton = document.getElementById('deleteButton');
const cancelButton = document.getElementById('cancelButton');
const statusElement = document.getElementById('status');

confirmDeleteInput.addEventListener('change', () => {
  deleteButton.disabled = !confirmDeleteInput.checked;
});

previewButton.addEventListener('click', async () => {
  await runAction('CHATGPT_BULK_DELETE_PREVIEW');
});

deleteButton.addEventListener('click', async () => {
  await runAction('CHATGPT_BULK_DELETE_RUN');
});

cancelButton.addEventListener('click', async () => {
  await runAction('CHATGPT_BULK_DELETE_CANCEL');
});

async function runAction(type) {
  setStatus('Checking the current tab...');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id || !tab.url || !/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(tab.url)) {
    setStatus('Open ChatGPT in the current tab before using this extension.');
    return;
  }

  const keepNewest = parseCount(keepNewestInput.value, 0);
  const deleteLimit = parseOptionalCount(deleteLimitInput.value);

  try {
    const response = await chrome.tabs.sendMessage(tab.id, {
      type,
      options: {
        keepNewest,
        deleteLimit
      }
    });

    if (!response?.ok) {
      setStatus(response?.error || 'The extension could not complete the request.');
      return;
    }

    if (type === 'CHATGPT_BULK_DELETE_PREVIEW') {
      const preview = response.preview;
      const sample = preview.sampleTitles.length
        ? `\nExamples: ${preview.sampleTitles.join(' • ')}`
        : '';

      setStatus(
        `Found ${preview.total} conversations. This run will delete ${preview.toDelete} and keep ${preview.toKeep}.` +
        sample
      );
      return;
    }

    if (type === 'CHATGPT_BULK_DELETE_CANCEL') {
      setStatus('Stop request sent. The current run will halt shortly.');
      return;
    }

    const result = response.result;
    setStatus(
      `Deleted ${result.deletedCount} conversations. Kept ${result.keptCount}. ` +
      `Skipped ${result.skippedCount}.`
    );
  } catch (error) {
    const message = error?.message || 'Could not communicate with the page.';
    if (/Receiving end does not exist|Could not establish connection/i.test(message)) {
      setStatus('Refresh the ChatGPT tab once after loading or reloading the extension, then try again.');
      return;
    }

    setStatus(message);
  }
}

function parseCount(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    return fallback;
  }

  return parsed;
}

function parseOptionalCount(value) {
  if (!value.trim()) {
    return null;
  }

  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed < 1) {
    return null;
  }

  return parsed;
}

function setStatus(message) {
  statusElement.textContent = message;
}
