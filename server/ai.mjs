/**
 * Multi-format LLM adapter supporting OpenAI Compatible, Anthropic, and Google Gemini APIs.
 * Supports configurable thinking mode and input/output token limits.
 * API keys live strictly server-side and are never returned to the browser.
 */

export const SUPPORTED_FORMATS = ['openai', 'anthropic', 'gemini'];
export const SUPPORTED_THINKING = ['off', 'auto', 'low', 'medium', 'high'];

export function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

/** Rejects malformed URLs and non-HTTP(S) schemes; blocks cloud metadata endpoints. */
export function validateBaseUrl(url) {
  const s = normalizeBase(url);
  if (!s) throw new Error('未填写 API 地址');
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error('API 地址格式不正确');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error('API 地址仅支持 http 或 https 协议');
  }
  const host = u.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host === 'metadata') {
    throw new Error('不允许访问内部元数据地址');
  }
  return s;
}

export function normalizeFormat(fmt) {
  const f = String(fmt || 'openai').trim().toLowerCase();
  return SUPPORTED_FORMATS.includes(f) ? f : 'openai';
}

export function normalizeThinking(t) {
  const v = String(t || 'auto').trim().toLowerCase();
  return SUPPORTED_THINKING.includes(v) ? v : 'auto';
}

function parseImageData(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const m = s.match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i);
  if (m) {
    const mime = m[1].toLowerCase();
    const data = m[2].replace(/\s+/g, '');
    return { mime, data, dataUrl: `data:${mime};base64,${data}` };
  }
  const clean = s.replace(/\s+/g, '');
  if (clean.length < 32) return null;
  return { mime: 'image/jpeg', data: clean, dataUrl: `data:image/jpeg;base64,${clean}` };
}

/**
 * Builds the HTTP request URL, headers, and JSON body for any of the 3 supported formats.
 * Supports optional multimodal `images` (base64 JPEG/PNG or data URLs) for VLM critique.
 * Exported as pure logic for unit testing.
 */
export function buildRequest(cfg, opts) {
  const format = normalizeFormat(cfg.format);
  const base = validateBaseUrl(cfg.base_url);
  const model = String(cfg.model || '').trim();
  const key = String(cfg.key || '').trim();
  if (!model) throw new Error('未填写模型 ID');
  if (!key) throw new Error('未填写 API Key');

  const { system = '', user = '', images = [], maxTokens, temperature = 0.45, json = false } = opts;
  const parsedImages = Array.isArray(images) ? images.slice(0, 4).map(parseImageData).filter(Boolean) : [];
  const thinking = normalizeThinking(cfg.thinking);
  const configuredOut = Math.max(256, Math.min(262144, Number(cfg.max_output_tokens) || 8192));
  const outLimit = Math.min(configuredOut, Math.max(256, Number(maxTokens) || configuredOut));

  if (format === 'anthropic') {
    const endpoint = base.endsWith('/messages') ? base : `${base}/messages`;
    const userContent = parsedImages.length
      ? [
          ...parsedImages.map((im) => ({
            type: 'image',
            source: { type: 'base64', media_type: im.mime, data: im.data },
          })),
          { type: 'text', text: user },
        ]
      : user;
    const body = {
      model,
      max_tokens: outLimit,
      system: system || undefined,
      messages: [{ role: 'user', content: userContent }],
    };
    if (thinking !== 'off' && thinking !== 'auto') {
      const budgetMap = { low: 1024, medium: 2048, high: 4096 };
      const budget = Math.min(Math.max(1024, budgetMap[thinking] || 1024), Math.max(1024, outLimit - 512));
      if (outLimit > budget + 256) {
        body.thinking = { type: 'enabled', budget_tokens: budget };
      }
    } else if (thinking === 'off') {
      body.temperature = temperature;
    } else {
      body.temperature = temperature;
    }
    return {
      format,
      url: endpoint,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body,
    };
  }

  if (format === 'gemini') {
    const cleanBase = base.replace(/\/models\/[^/]+(:generateContent)?$/i, '');
    const endpoint = `${cleanBase}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const generationConfig = {
      temperature,
      maxOutputTokens: outLimit,
    };
    if (json) generationConfig.responseMimeType = 'application/json';
    if (thinking === 'off') {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    } else if (thinking === 'low' || thinking === 'medium' || thinking === 'high') {
      const b = { low: 1024, medium: 2048, high: 4096 }[thinking];
      generationConfig.thinkingConfig = { thinkingBudget: b };
    }
    const parts = [{ text: user }];
    for (const im of parsedImages) {
      parts.push({ inlineData: { mimeType: im.mime, data: im.data } });
    }
    const body = {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts }],
      generationConfig,
    };
    return {
      format,
      url: endpoint,
      headers: { 'Content-Type': 'application/json' },
      body,
    };
  }

  // Default: OpenAI Compatible
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  const userContent = parsedImages.length
    ? [
        { type: 'text', text: user },
        ...parsedImages.map((im) => ({
          type: 'image_url',
          image_url: { url: im.dataUrl, detail: 'low' },
        })),
      ]
    : user;
  messages.push({ role: 'user', content: userContent });
  const body = {
    model,
    messages,
    temperature,
    max_tokens: outLimit,
  };
  if (json) body.response_format = { type: 'json_object' };
  if (thinking === 'off') {
    body.reasoning_effort = 'none';
  } else if (thinking === 'low' || thinking === 'medium' || thinking === 'high') {
    body.reasoning_effort = thinking;
  }
  return {
    format,
    url: endpoint,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body,
  };
}

/** Extracts assistant text content from any of the 3 response payloads. */
export function extractText(format, data) {
  if (!data || typeof data !== 'object') return '';
  if (format === 'anthropic') {
    const blocks = Array.isArray(data.content) ? data.content : [];
    const textBlock = blocks.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
    return textBlock.trim();
  }
  if (format === 'gemini') {
    const parts = data.candidates?.[0]?.content?.parts || [];
    return parts.filter((p) => p && typeof p.text === 'string' && !p.thought).map((p) => p.text).join('\n').trim();
  }
  const msg = data.choices?.[0]?.message || {};
  if (typeof msg.content === 'string' && msg.content.trim()) return msg.content.trim();
  if (Array.isArray(msg.content)) {
    return msg.content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('\n').trim();
  }
  return '';
}

/** Robustly parses a JSON object even if the model wraps it in <think> blocks or markdown fences. */
export function extractJson(raw) {
  let s = String(raw || '').trim();
  // Strip <think>...</think> reasoning blocks if present
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) s = fenced[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
    throw new Error('模型返回的内容不是有效的 JSON');
  }
}

async function rawFetch(url, headers, body, signal, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* non-JSON error body */ }
    return { ok: res.ok, status: res.status, text, data };
  } catch (e) {
    if (e?.name === 'AbortError') {
      throw new Error(signal?.aborted ? '已取消' : `请求超时（>${Math.round(timeoutMs / 1000)}s）`);
    }
    throw new Error(`连接失败：${e?.message || e}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function waitMs(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('已取消'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function chat(cfg, opts) {
  const { signal, timeoutMs = 110_000 } = opts;
  const req = buildRequest(cfg, opts);
  let body = { ...req.body };
  let res = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    res = await rawFetch(req.url, req.headers, body, signal, timeoutMs);
    if (res.ok) {
      const content = extractText(req.format, res.data);
      if (content) {
        return { content, model: res.data?.model || cfg.model };
      }
      // Reasoning models (e.g. GLM-5.3-Flash) can exhaust max_tokens inside reasoning_content;
      // bump max_tokens cleanly and retry once.
      const maxCap = Math.max(2048, Math.min(262144, Number(cfg.max_output_tokens) || 16384));
      if (req.format === 'openai' && (body.max_tokens || 0) < maxCap && attempt < 2) {
        body = { ...body, max_tokens: Math.min(maxCap, Math.max(4096, (body.max_tokens || 2048) * 2)) };
        continue;
      }
      throw new Error('模型返回了空内容');
    }

    // Some OpenAI-compatible gateways reject `reasoning_effort` or `response_format` with 400/503
    if (
      req.format === 'openai' &&
      (res.status === 400 || res.status === 503) &&
      (body.reasoning_effort !== undefined || body.response_format !== undefined)
    ) {
      const nextBody = { ...body };
      delete nextBody.reasoning_effort;
      if (res.status === 400) delete nextBody.response_format;
      body = nextBody;
      await waitMs(600, signal);
      continue;
    }

    // Transient gateway/provider hiccup (e.g. 502/503/429)
    if ((res.status === 429 || res.status === 502 || res.status === 503) && attempt < 2) {
      await waitMs(1200 * (attempt + 1), signal);
      continue;
    }
    break;
  }

  const msg = res?.data?.error?.message || res?.data?.msg || res?.data?.message || res?.text?.slice(0, 240) || `HTTP ${res?.status || 'ERR'}`;
  throw new Error(`${res?.status || 500} ${msg}`);
}

export async function probe(cfg) {
  const t0 = Date.now();
  const r = await chat(cfg, {
    user: 'Reply with OK only.',
    maxTokens: 1024,
    temperature: 0,
    timeoutMs: 35_000,
  });
  return { ok: true, model: r.model, latency_ms: Date.now() - t0, message: r.content.slice(0, 80) };
}
