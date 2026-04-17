# ChatGPT Bulk Delete Extension

This is a small Chromium extension that bulk deletes your ChatGPT conversations.

## What it does

- Shows a preview of how many conversations will be removed.
- Lets you keep the newest `N` conversations.
- Lets you delete all matching conversations or cap the run with a limit.
- Shows progress directly on the ChatGPT page while it works.

## Load it in your browser

1. Open `chrome://extensions` or `edge://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select the `chatgpt-bulk-delete-extension` folder.
5. Refresh any already-open ChatGPT tab once so the content script loads.

## How to use it

1. Open ChatGPT in a tab and make sure you are logged in.
2. Click the extension icon.
3. Optionally set:
   - `Keep newest conversations`
   - `Delete limit`
4. Click **Preview** to see what will be deleted.
5. Check the confirmation box.
6. Click **Delete**.

## Notes

- Deletions are permanent.
- The extension uses ChatGPT's web app requests from your signed-in browser session.
- If OpenAI changes ChatGPT's internal web API, the extension may need a small update.
