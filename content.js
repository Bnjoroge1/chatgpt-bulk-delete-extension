const REQUEST_TYPES = {
  preview: 'CHATGPT_BULK_DELETE_PREVIEW',
  run: 'CHATGPT_BULK_DELETE_RUN',
  cancel: 'CHATGPT_BULK_DELETE_CANCEL'
};

const runtimeState = {
  accessToken: null,
  isRunning: false,
  abortController: null,
  overlay: null
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type || !Object.values(REQUEST_TYPES).includes(message.type)) {
    return false;
  }

  if (!isSupportedHost()) {
    sendResponse({ ok: false, error: 'This extension only works on ChatGPT.' });
    return false;
  }

  if (message.type === REQUEST_TYPES.cancel) {
    if (runtimeState.abortController) {
      runtimeState.abortController.abort();
    }

    sendResponse({ ok: true });
    return false;
  }

  handleRequest(message)
    .then(sendResponse)
    .catch((error) => {
      const isAbortError = error?.name === 'AbortError';
      sendResponse({
        ok: false,
        error: isAbortError ? 'Bulk deletion stopped.' : error.message
      });
    });

  return true;
});

async function handleRequest(message) {
  const options = normalizeOptions(message.options);

  if (message.type === REQUEST_TYPES.preview) {
    const preview = await previewDeletion(options);
    return { ok: true, preview };
  }

  if (runtimeState.isRunning) {
    throw new Error('A bulk deletion run is already in progress.');
  }

  runtimeState.isRunning = true;
  runtimeState.abortController = new AbortController();

  try {
    const result = await deleteConversations(options, runtimeState.abortController.signal);
    return { ok: true, result };
  } finally {
    runtimeState.isRunning = false;
    runtimeState.abortController = null;
    clearOverlayAfterDelay();
  }
}

function normalizeOptions(options) {
  return {
    keepNewest: Number.isInteger(options?.keepNewest) && options.keepNewest >= 0 ? options.keepNewest : 0,
    deleteLimit: Number.isInteger(options?.deleteLimit) && options.deleteLimit > 0 ? options.deleteLimit : null
  };
}

async function previewDeletion(options) {
  updateOverlay('Loading your conversation list...');

  const token = await getAccessToken();
  const firstPage = await fetchConversationPage(token, 0, 20);
  const total = inferTotalConversationCount(firstPage);
  const toDelete = calculateDeleteCount(total, options.keepNewest, options.deleteLimit);
  const sampleTitles = (firstPage.items || [])
    .slice(options.keepNewest, options.keepNewest + Math.min(toDelete, 3))
    .map((item) => sanitizeTitle(item.title));

  updateOverlay(`Preview ready: ${toDelete} conversations marked for deletion.`);

  return {
    total,
    toDelete,
    toKeep: Math.min(total, options.keepNewest),
    sampleTitles
  };
}

async function deleteConversations(options, signal) {
  updateOverlay('Fetching conversations to delete...');
  throwIfAborted(signal);

  const token = await getAccessToken();
  const firstPage = await fetchConversationPage(token, 0, 100, signal);
  const total = inferTotalConversationCount(firstPage);
  const deleteCount = calculateDeleteCount(total, options.keepNewest, options.deleteLimit);

  if (deleteCount === 0) {
    updateOverlay('Nothing to delete with the current settings.');
    return {
      deletedCount: 0,
      keptCount: Math.min(total, options.keepNewest),
      skippedCount: 0
    };
  }

  const neededConversationCount = options.keepNewest + deleteCount;
  const conversations = await collectConversations(token, firstPage, neededConversationCount, signal);
  const targets = conversations.slice(options.keepNewest, options.keepNewest + deleteCount);

  let deletedCount = 0;
  let skippedCount = 0;

  for (const [index, conversation] of targets.entries()) {
    throwIfAborted(signal);
    updateOverlay(`Deleting ${index + 1} of ${targets.length}: ${sanitizeTitle(conversation.title)}`);

    try {
      await hideConversation(token, conversation.id, signal);
      deletedCount += 1;
    } catch (error) {
      skippedCount += 1;
      console.warn('Could not delete conversation', conversation.id, error);
    }

    await delay(140, signal);
  }

  updateOverlay(`Finished. Deleted ${deletedCount} conversation${deletedCount === 1 ? '' : 's'}.`);

  return {
    deletedCount,
    keptCount: Math.min(total, options.keepNewest),
    skippedCount
  };
}

async function collectConversations(token, firstPage, desiredCount, signal) {
  const items = [...(firstPage.items || [])];
  const pageSize = 100;
  let offset = items.length;

  while (items.length < desiredCount) {
    throwIfAborted(signal);

    const page = await fetchConversationPage(token, offset, pageSize, signal);
    const nextItems = page.items || [];

    if (!nextItems.length) {
      break;
    }

    items.push(...nextItems);
    offset += nextItems.length;
  }

  return items;
}

function calculateDeleteCount(total, keepNewest, deleteLimit) {
  const available = Math.max(0, total - keepNewest);
  return deleteLimit ? Math.min(available, deleteLimit) : available;
}

function inferTotalConversationCount(page) {
  if (typeof page?.total === 'number') {
    return page.total;
  }

  if (Array.isArray(page?.items)) {
    return page.items.length;
  }

  return 0;
}

async function getAccessToken() {
  if (runtimeState.accessToken) {
    return runtimeState.accessToken;
  }

  const response = await fetch('/api/auth/session', {
    credentials: 'include',
    headers: {
      Accept: 'application/json'
    }
  });

  if (!response.ok) {
    throw new Error(`Could not load your ChatGPT session (${response.status}).`);
  }

  const session = await response.json();
  const token = session?.accessToken;

  if (!token) {
    throw new Error('Could not find an access token. Make sure you are logged into ChatGPT.');
  }

  runtimeState.accessToken = token;
  return token;
}

async function fetchConversationPage(token, offset, limit, signal) {
  const response = await requestWithAuth(`/backend-api/conversations?offset=${offset}&limit=${limit}&order=updated`, {
    method: 'GET',
    signal
  }, token);

  if (!response.ok) {
    throw new Error(`Could not fetch conversations (${response.status}). ChatGPT may have changed its internal API.`);
  }

  return response.json();
}

async function hideConversation(token, conversationId, signal) {
  const response = await requestWithAuth(`/backend-api/conversation/${conversationId}`, {
    method: 'PATCH',
    signal,
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ is_visible: false })
  }, token, true);

  if (!response.ok) {
    throw new Error(`Delete failed with status ${response.status}.`);
  }
}

async function requestWithAuth(path, options, token, retryOnUnauthorized = true) {
  const response = await fetch(path, {
    ...options,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });

  if (response.status !== 401 || !retryOnUnauthorized) {
    return response;
  }

  runtimeState.accessToken = null;
  const freshToken = await getAccessToken();

  return fetch(path, {
    ...options,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${freshToken}`,
      ...(options.headers || {})
    }
  });
}

function updateOverlay(message) {
  if (!runtimeState.overlay) {
    const overlay = document.createElement('div');
    overlay.id = 'chatgpt-bulk-delete-overlay';
    overlay.style.position = 'fixed';
    overlay.style.right = '16px';
    overlay.style.bottom = '16px';
    overlay.style.zIndex = '2147483647';
    overlay.style.maxWidth = '340px';
    overlay.style.padding = '12px 14px';
    overlay.style.borderRadius = '12px';
    overlay.style.background = 'rgba(17, 24, 39, 0.94)';
    overlay.style.color = '#f9fafb';
    overlay.style.font = '13px/1.4 Inter, system-ui, sans-serif';
    overlay.style.boxShadow = '0 10px 30px rgba(0, 0, 0, 0.35)';
    overlay.style.pointerEvents = 'none';
    document.documentElement.appendChild(overlay);
    runtimeState.overlay = overlay;
  }

  runtimeState.overlay.textContent = message;
}

function clearOverlayAfterDelay() {
  window.setTimeout(() => {
    if (!runtimeState.overlay) {
      return;
    }

    runtimeState.overlay.remove();
    runtimeState.overlay = null;
  }, 5000);
}

function sanitizeTitle(title) {
  const normalized = String(title || 'Untitled conversation').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return 'Untitled conversation';
  }

  return normalized.length > 48 ? `${normalized.slice(0, 45)}...` : normalized;
}

function isSupportedHost() {
  return location.hostname === 'chatgpt.com' || location.hostname === 'chat.openai.com';
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError');
  }
}

function delay(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(resolve, milliseconds);

    if (!signal) {
      return;
    }

    signal.addEventListener('abort', () => {
      window.clearTimeout(timeoutId);
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    }, { once: true });
  });
}
