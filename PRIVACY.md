# Privacy Policy — Chrome Extensions Suite

**Last Updated:** December 29, 2026  
**Developer Contact:** `anson666@gmail.com`

This Privacy Policy applies to the following local-first Chrome extensions:
- **WA Desk CRM — WhatsApp Web Mini-CRM & Quick Replies**
- **PromptVault — Universal AI Slash Prompts & Snippets**
- **TV Sniper Journal — TradingView Lot Calculator & Journal**

---

## 1. Zero Data Collection & 100% Local Storage

None of our extensions collect, transmit, sell, rent, or share any personal data, browsing history, chat messages, prompt text, trade records, or screenshots with the developer or any third party.

All data you create or save is stored **100% locally inside your own browser** using Chrome's `chrome.storage.local` API. We operate **no backend servers, no tracking pixels, and no third-party analytics**.

---

## 2. Extension-Specific Permissions

### A. WA Desk CRM (`wa-desk-crm.html`)
- **`storage`**: Saves lead stages, deal values, notes, quick reply templates, reminder metadata, and local license status in `chrome.storage.local`.
- **`alarms`**: Schedules local follow-up reminder timers requested by you (+30m, +2h, Tomorrow 10:00, or custom date/time).
- **`notifications`**: Displays Chrome desktop notifications when a scheduled reminder is due.
- **Host permission (`https://web.whatsapp.com/*`)**: Injects the isolated CRM sidebar inside WhatsApp Web, reads the active chat title when open, and inserts user-selected quick replies into the message box. The extension **never auto-sends messages** or scrapes chat history.

### B. PromptVault Universal (`promptvault.html`)
- **`storage`**: Saves your custom `/slash` prompt templates, saved snippets, and local license status in `chrome.storage.local`.
- **`contextMenus`**: Adds a right-click menu item ("Save selection to PromptVault") so you can save highlighted text on demand.
- **`activeTab`**: Reads the active tab URL when saving a snippet via the context menu and notifies that tab's extension sidebar.
- **Host permissions (ChatGPT, Gemini, Claude, DeepSeek, Perplexity, Grok, NotebookLM)**: Required to display the `/slash` command palette, floating highlight-save button, and sidebar drawer on those supported AI websites.

### C. TV Sniper Journal (`tv-sniper-journal.html`)
- **`storage`**: Saves calculator settings, logged trades, compressed user-captured chart screenshots, and local license status in `chrome.storage.local`.
- **`activeTab`**: Supports user-initiated chart screenshot capture and TradingView tab interaction.
- **Host permissions (`<all_urls>` + TradingView)**: Content scripts inject **only** on `tradingview.com`. `<all_urls>` is required in Manifest V3 so `chrome.tabs.captureVisibleTab()` can capture the current TradingView chart image when you click the **Capture & Log** button inside the sidebar panel. Capture never runs automatically and never leaves your browser.
- **Disclaimer**: TV Sniper Journal is a calculation and journaling utility only and does not constitute financial or investment advice.

---

## 3. Your Control Over Data

- Export your data anytime via **CSV**, **Markdown (`.md`)**, or **JSON** directly inside each extension.
- Delete individual entries at any time inside the extension interface.
- Uninstalling an extension permanently removes all locally stored data from Chrome.

---

## 4. Children's Privacy

Our extensions are general productivity tools not directed at children under 13, and we do not knowingly collect any personal information from anyone.

---

## 5. Contact

If you have questions about this Privacy Policy, please email: **anson666@gmail.com**
