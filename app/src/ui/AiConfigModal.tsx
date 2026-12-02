import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { aiApi, ApiFormat, AiConfigPatch, ThinkingMode, StatusInfo } from '../game/aiClient';
import { IconClose } from './icons';

interface AiConfigModalProps {
  onClose: () => void;
  onSaved?: (status: StatusInfo) => void;
}

type Line = { text: string; kind: 'ok' | 'err' | 'info' } | null;

const FORMAT_OPTIONS: { v: ApiFormat; label: string; placeholder: string }[] = [
  { v: 'openai', label: 'OpenAI 兼容', placeholder: 'https://www.aiping.cn/api/v1' },
  { v: 'anthropic', label: 'Anthropic', placeholder: 'https://api.anthropic.com/v1' },
  { v: 'gemini', label: 'Gemini', placeholder: 'https://generativelanguage.googleapis.com/v1beta' },
];

const THINKING_OPTIONS: { v: ThinkingMode; label: string }[] = [
  { v: 'off', label: '关闭' },
  { v: 'auto', label: '自动' },
  { v: 'low', label: '低' },
  { v: 'medium', label: '中' },
  { v: 'high', label: '高' },
];

/**
 * Clean centered modal popup for AI model configuration.
 * Keeps strictly the essential controls: API format (OpenAI / Anthropic / Gemini),
 * Base URL, Model ID, API Key, Thinking Mode, and Context Length (input / output tokens).
 */
export function AiConfigModal({ onClose, onSaved }: AiConfigModalProps) {
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<Line>(null);
  const dirty = useRef(false);

  const [form, setForm] = useState<{
    format: ApiFormat;
    base_url: string;
    model: string;
    key: string;
    thinking: ThinkingMode;
    max_input_tokens: number;
    max_output_tokens: number;
  }>({
    format: 'openai',
    base_url: '',
    model: '',
    key: '',
    thinking: 'off',
    max_input_tokens: 1000000,
    max_output_tokens: 128000,
  });

  const applyStatus = useCallback(
    (s: StatusInfo, forceSync: boolean) => {
      setStatus(s);
      if (forceSync || !dirty.current) {
        dirty.current = false;
        setForm({
          format: s.ai.format || 'openai',
          base_url: s.ai.base_url || '',
          model: s.ai.model || '',
          key: '',
          thinking: s.ai.thinking || 'off',
          max_input_tokens: s.ai.max_input_tokens || 1000000,
          max_output_tokens: s.ai.max_output_tokens || 128000,
        });
      }
      if (s.ai.probe) {
        setLine(
          s.ai.probe.ok
            ? { text: `连接正常 · ${s.ai.model} (${s.ai.probe.latency_ms}ms)`, kind: 'ok' }
            : { text: `连接失败：${s.ai.probe.error ?? '无响应'}`, kind: 'err' },
        );
      }
    },
    [],
  );

  const load = useCallback(async () => {
    try {
      const s = await aiApi.status();
      applyStatus(s, false);
      setOffline(null);
    } catch (e) {
      setOffline(e instanceof Error ? e.message : String(e));
    }
  }, [applyStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const edit = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    dirty.current = true;
    setForm((f) => ({ ...f, [k]: v }));
  };

  const buildPatch = (): AiConfigPatch => ({
    format: form.format,
    base_url: form.base_url.trim(),
    model: form.model.trim(),
    thinking: form.thinking,
    max_input_tokens: Math.max(1024, Math.round(Number(form.max_input_tokens) || 128000)),
    max_output_tokens: Math.max(256, Math.round(Number(form.max_output_tokens) || 8192)),
    enabled: true,
    ...(form.key.trim() ? { key: form.key.trim() } : {}),
  });

  const handleSave = async (): Promise<boolean> => {
    setBusy(true);
    setLine({ text: '正在保存配置…', kind: 'info' });
    try {
      const s = await aiApi.saveConfig(buildPatch());
      applyStatus(s, true);
      onSaved?.(s);
      setLine({ text: '配置已保存', kind: 'ok' });
      return true;
    } catch (e) {
      setLine({ text: `保存失败：${e instanceof Error ? e.message : String(e)}`, kind: 'err' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setLine({ text: '正在保存并测试连接…', kind: 'info' });
    try {
      const saved = await aiApi.saveConfig(buildPatch());
      applyStatus(saved, true);
      onSaved?.(saved);
      const r = await aiApi.test();
      setLine({
        text: r.ok ? `连接成功 · ${r.model} (${r.latency_ms}ms)` : `连接失败：${r.message}`,
        kind: r.ok ? 'ok' : 'err',
      });
    } catch (e) {
      setLine({ text: `测试失败：${e instanceof Error ? e.message : String(e)}`, kind: 'err' });
    } finally {
      setBusy(false);
    }
  };

  const handleClearKey = async () => {
    setBusy(true);
    try {
      const s = await aiApi.saveConfig({ key: null });
      dirty.current = false;
      setForm((f) => ({ ...f, key: '' }));
      applyStatus(s, true);
      onSaved?.(s);
      setLine({ text: '已清除 API Key', kind: 'info' });
    } catch (e) {
      setLine({ text: `清除失败：${e instanceof Error ? e.message : String(e)}`, kind: 'err' });
    } finally {
      setBusy(false);
    }
  };

  const activeFormat = FORMAT_OPTIONS.find((o) => o.v === form.format) ?? FORMAT_OPTIONS[0];

  return createPortal(
    <div
      className="ai-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="模型配置"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ai-modal-card" onKeyDown={(e) => e.stopPropagation()}>
        <div className="ai-modal-head">
          <div>
            <h2 className="ai-modal-title">模型配置</h2>
            <p className="ai-modal-sub">支持 OpenAI / Anthropic / Gemini 三种接口格式</p>
          </div>
          <button className="ai-modal-close ctl" onClick={onClose} aria-label="关闭模型配置">
            <IconClose size={20} />
          </button>
        </div>

        {offline && (
          <div className="ai-modal-offline">
            本地服务暂未连接（{offline}），保存后请确保服务端处于运行状态。
          </div>
        )}

        <div className="ai-modal-body">
          <div className="ai-field">
            <label className="ai-label">API 格式</label>
            <div className="ai-seg">
              {FORMAT_OPTIONS.map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  className={form.format === opt.v ? 'on' : ''}
                  onClick={() => edit('format', opt.v)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="ai-field">
            <label className="ai-label" htmlFor="ai-base-url">接口地址（Base URL）</label>
            <input
              id="ai-base-url"
              className="ai-input ctl"
              type="url"
              value={form.base_url}
              placeholder={activeFormat.placeholder}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => edit('base_url', e.target.value)}
            />
          </div>

          <div className="ai-field">
            <label className="ai-label" htmlFor="ai-model-id">模型 ID</label>
            <input
              id="ai-model-id"
              className="ai-input ctl"
              type="text"
              value={form.model}
              placeholder="例如 GLM-5.3-Flash / claude-sonnet-4 / gemini-2.5-flash"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => edit('model', e.target.value)}
            />
          </div>

          <div className="ai-field">
            <div className="ai-label-row">
              <label className="ai-label" htmlFor="ai-api-key">API Key</label>
              <span className="ai-hint">
                {status?.ai.has_key ? `已保存 ${status.ai.key_hint}（留空保持不变）` : '仅保存在本机服务端'}
              </span>
            </div>
            <div className="ai-key-row">
              <input
                id="ai-api-key"
                className="ai-input ctl"
                type="password"
                value={form.key}
                placeholder={status?.ai.has_key ? '输入新 Key 以覆盖，留空不变' : '粘贴 API Key'}
                spellCheck={false}
                autoComplete="new-password"
                onChange={(e) => edit('key', e.target.value)}
              />
              {status?.ai.has_key && (
                <button type="button" className="ai-btn-lite ctl" disabled={busy} onClick={() => void handleClearKey()}>
                  清除
                </button>
              )}
            </div>
          </div>

          <div className="ai-field">
            <label className="ai-label">思考模式</label>
            <div className="ai-seg compact">
              {THINKING_OPTIONS.map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  className={form.thinking === opt.v ? 'on' : ''}
                  onClick={() => edit('thinking', opt.v)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="ai-field-grid">
            <div className="ai-field">
              <label className="ai-label" htmlFor="ai-max-in">最大输入上下文</label>
              <input
                id="ai-max-in"
                className="ai-input ctl"
                type="number"
                min={1024}
                step={1024}
                value={form.max_input_tokens}
                onChange={(e) => edit('max_input_tokens', Number(e.target.value))}
              />
            </div>
            <div className="ai-field">
              <label className="ai-label" htmlFor="ai-max-out">最大输出上下文</label>
              <input
                id="ai-max-out"
                className="ai-input ctl"
                type="number"
                min={256}
                step={512}
                value={form.max_output_tokens}
                onChange={(e) => edit('max_output_tokens', Number(e.target.value))}
              />
            </div>
          </div>
        </div>

        <div className="ai-modal-foot">
          <div className={`ai-modal-status ${line?.kind ?? ''}`}>{line?.text ?? ''}</div>
          <div className="ai-modal-actions">
            <button type="button" className="ai-btn-secondary ctl" disabled={busy} onClick={() => void handleTest()}>
              测试连接
            </button>
            <button type="button" className="ai-btn-primary ctl" disabled={busy} onClick={() => void handleSave()}>
              保存配置
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
