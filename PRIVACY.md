# Privacy Policy — Chrome Extensions Suite

**Last Updated:** December 31, 2026  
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

### A. WA Desk CRM (`wa-desk-crm.html`) — v1.2.0
- **`storage`**: Saves lead stages, deal values, notes, quick reply templates, Shop Knowledge Box, reminder metadata, AI usage count, AI draft mode preferences (`wa_crm_ai_prefs`), BYOK API settings (never exported in JSON backups), and local license status in `chrome.storage.local`.
- **`alarms`**: Schedules local follow-up reminder timers requested by you (+30m, +2h, Tomorrow 10:00, or custom date/time).
- **`notifications`**: Displays Chrome desktop notifications when a scheduled reminder is due.
- **Host permission (`https://web.whatsapp.com/*`)**: Injects the isolated CRM sidebar and chat-list stage badges inside WhatsApp Web, reads the active chat title, reads recent messages from the **currently open chat** for Manual Draft or opt-in Auto-Draft Co-Pilot, and inserts user-approved drafts/replies into the message box. The extension **never auto-sends messages** and never switches chats in the background.
- **BYOK AI & Gumroad License Verification host permissions** (`generativelanguage.googleapis.com`, `api.openai.com`, `api.anthropic.com`, `api.deepseek.com`, `openrouter.ai`, `api.gumroad.com`, plus `optional_host_permissions` for custom OpenAI-compatible endpoints): AI requests go directly from the browser to the user's chosen provider using their own API key (Manual Draft by default; opt-in Auto-Draft Co-Pilot only drafts for the active chat). `api.gumroad.com` is called strictly when the user clicks **Unlock Pro / Re-verify Key** to verify a Gumroad license key. No developer server is involved.

### B. PromptVault Universal (`promptvault.html`)
- **`storage`**: Saves your custom `/slash` prompt templates, saved snippets, and local license status in `chrome.storage.local`.
- **`contextMenus`**: Adds a right-click menu item ("Save selection to PromptVault") so you can save highlighted text on demand.
- **`activeTab`**: Reads the active tab URL when saving a snippet via the context menu and notifies that tab's extension sidebar.
- **Host permissions (ChatGPT, Gemini, Claude, DeepSeek, Perplexity, Grok, NotebookLM)**: Required to display the `/slash` command palette, floating highlight-save button, and sidebar drawer on those supported AI websites.

### C. TV Sniper Journal (`tv-sniper-journal.html`) — v1.3.0
- **`storage` & `unlimitedStorage`**: Saves calculator settings, logged trades, lossless HD PNG multi-chart screenshots (exported inside two-sheet `.xlsx` workbooks: `Trade Journal` + `Summary`), custom setups/emotions, theme/layout preferences, local BYOK AI config (API key excluded from JSON backups), AI usage counter, and local license status in `chrome.storage.local`.
- **`activeTab`**: Supports user-initiated chart screenshot capture and TradingView tab interaction.
- **Host permissions (`<all_urls>` + TradingView)**: Content scripts inject **only** on `tradingview.com`. `<all_urls>` is required in Manifest V3 so `chrome.tabs.captureVisibleTab()` can capture the current TradingView chart image when you click **Snap (+1)** or **Capture & Log**, and to allow direct browser-to-provider calls for optional BYOK AI features.
- **Optional BYOK AI Features (User-Initiated Only)**: Only when you explicitly click **Run AI Review**, **AI Notes**, or **Test Connection** does the extension send either pre-computed text stats/trade summaries (for AI Review Coach, no images) or a resized JPEG copy of your selected chart image (for AI Chart Notes) directly to your chosen provider (Google Gemini, OpenAI, Anthropic Claude, DeepSeek, OpenRouter, or your Custom OpenAI-Compatible endpoint) using your own API key. No developer server is involved, and API keys are never exported in JSON backups.
- **Disclaimer**: TV Sniper Journal (including optional AI Coach & Chart Notes) is a calculation and journaling utility only and does not provide buy/sell signals, price predictions, or financial/investment advice.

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
