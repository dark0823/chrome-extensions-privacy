(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.QuietPDFAI = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  const AI_PROVIDERS = {
    gemini: {
      id: "gemini",
      label: "Google Gemini (Free tier supported)",
      defaultModel: "gemini-3.5-flash-lite",
      docsUrl: "https://aistudio.google.com/apikey"
    },
    openai: {
      id: "openai",
      label: "OpenAI / ChatGPT",
      defaultModel: "gpt-5.4-mini",
      docsUrl: "https://platform.openai.com/api-keys"
    },
    claude: {
      id: "claude",
      label: "Anthropic Claude",
      defaultModel: "claude-haiku-5-5",
      docsUrl: "https://console.anthropic.com/settings/keys"
    },
    deepseek: {
      id: "deepseek",
      label: "DeepSeek",
      defaultModel: "deepseek-chat",
      docsUrl: "https://platform.deepseek.com/api_keys"
    },
    openrouter: {
      id: "openrouter",
      label: "OpenRouter",
      defaultModel: "google/gemini-3.5-flash-lite",
      docsUrl: "https://openrouter.ai/keys"
    },
    custom: {
      id: "custom",
      label: "Custom OpenAI-Compatible",
      defaultModel: "llama-3.3-70b-versatile",
      docsUrl: ""
    }
  };

  function buildContext(pagesText) {
    const joined = (Array.isArray(pagesText) ? pagesText : [])
      .map((p) => `[Page ${p.page}]\n${p.text || "(no extractable text)"}`)
      .join("\n\n");
    return joined.slice(0, 28000);
  }

  function buildPrompts({ task, pagesText, question, targetLang }) {
    const ctx = buildContext(pagesText);
    const lang = String(targetLang || "Chinese Simplified").trim();
    if (task === "summarize") {
      return {
        system: "You are a precise document analyst. Summarize strictly from the provided PDF text and ALWAYS cite exact pages as [Page X]. Never invent facts.",
        user: `Provide:\n1. Executive Summary (3–5 bullets)\n2. Key Figures, Dates & Obligations\n3. Potential Risks / Red Flags to double-check\nEvery bullet must include [Page X] citations.\n\nPDF TEXT:\n${ctx}`
      };
    }
    if (task === "qa") {
      return {
        system: "Answer strictly from the provided PDF text. Cite exact pages as [Page X]. If the document does not state the answer, reply clearly that it is not specified.",
        user: `Question: ${String(question || "").trim()}\n\nPDF TEXT:\n${ctx}`
      };
    }
    if (task === "translate") {
      return {
        system: "You are a professional legal & business translator. Produce a clean bilingual side-by-side layout: Original paragraph followed by accurate translation.",
        user: `Translate this PDF text into ${lang}. Preserve headings, numbers, and [Page X] markers.\nFormat each section as:\nOriginal: ...\n${lang}: ...\n\nPDF TEXT:\n${ctx}`
      };
    }
    if (task === "invoice_csv") {
      return {
        system: "Extract invoice/receipt/table line items strictly from the PDF text. Output ONLY raw valid RFC-4180 CSV with header: Item,Qty,UnitPrice,Total,Notes. No markdown fences or prose.",
        user: `Extract all line items and summary total into CSV.\n\nPDF TEXT:\n${ctx}`
      };
    }
    throw new Error(`Unsupported AI task: ${task}`);
  }

  async function runPdfAiTask(config, params) {
    const cfg = config || {};
    const provId = AI_PROVIDERS[cfg.provider] ? cfg.provider : "gemini";
    const apiKey = String(cfg.apiKey || "").trim();
    const model = String(cfg.model || AI_PROVIDERS[provId].defaultModel).trim();
    if (!apiKey) throw new Error("Please set your BYOK AI API Key first (top-right AI Key button).");

    const { system, user } = buildPrompts(params || {});
    let url = "";
    const headers = { "Content-Type": "application/json" };
    let body = {};

    if (provId === "gemini") {
      const cleanModel = model.replace(/^(?:models|google)\//i, "").trim();
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 2048 }
      };
    } else if (provId === "claude") {
      url = "https://api.anthropic.com/v1/messages";
      headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      body = {
        model,
        max_tokens: 1800,
        temperature: 0.2,
        system,
        messages: [{ role: "user", content: user }]
      };
    } else {
      if (provId === "openai") url = "https://api.openai.com/v1/chat/completions";
      else if (provId === "deepseek") url = "https://api.deepseek.com/chat/completions";
      else if (provId === "openrouter") url = "https://openrouter.ai/api/v1/chat/completions";
      else {
        const clean = String(cfg.baseUrl || "").trim().replace(/\/+$/, "");
        if (!clean) throw new Error("Custom Base URL required.");
        url = clean.endsWith("/chat/completions") ? clean : (/\/v\d+$/.test(clean) ? `${clean}/chat/completions` : `${clean}/v1/chat/completions`);
      }
      headers.Authorization = `Bearer ${apiKey}`;
      body = {
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user }
        ],
        max_tokens: 1800,
        temperature: 0.2
      };
    }

    const timeoutMs = 90000;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => "");
        throw new Error(`AI API error (${resp.status}): ${txt.slice(0, 180)}`);
      }
      const data = await resp.json();
      let text = "";
      if (provId === "gemini") {
        const ps = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
        text = Array.isArray(ps) ? ps.map((p) => p.text || "").join("") : "";
      } else if (provId === "claude") {
        text = Array.isArray(data.content) ? data.content.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";
      } else {
        text = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "";
      }
      return { ok: true, text: text.trim(), provider: AI_PROVIDERS[provId].label };
    } catch (err) {
      if ((err && err.name === "AbortError") || /aborted/i.test(String(err && err.message))) {
        throw new Error(`AI request timed out after ${timeoutMs / 1000}s. Please try again with a shorter document or retry.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return { AI_PROVIDERS, buildPrompts, runPdfAiTask };
});
