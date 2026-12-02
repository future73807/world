/**
 * Client for the game's local server: AI endpoint configuration (OpenAI / Anthropic / Gemini),
 * built-in 3D model generator status, and region generation jobs.
 * The server is the only process that touches API keys — keys never leave the server.
 */
import type { BiomeId, TileSpec } from './world';
import type { ModelEntry } from './assets';

export type ApiFormat = 'openai' | 'anthropic' | 'gemini';
export type ThinkingMode = 'off' | 'auto' | 'low' | 'medium' | 'high';

export interface AiInfo {
  enabled: boolean;
  format: ApiFormat;
  base_url: string;
  model: string;
  thinking: ThinkingMode;
  max_input_tokens: number;
  max_output_tokens: number;
  has_key: boolean;
  /** last four characters so the popup can confirm a key is stored */
  key_hint: string;
  probe: { ok: boolean; latency_ms: number; at: string; error?: string } | null;
}

export interface BlenderInfo {
  path: string;
  available: boolean;
  version: string;
  builtin?: boolean;
}

export interface StatusInfo {
  ok: boolean;
  configured: boolean;
  ai: AiInfo;
  allow_blender: boolean;
  blender: BlenderInfo;
  catalog: number;
  built: number;
  busy: boolean;
}

export interface RegionResult {
  spec: TileSpec;
  models: (ModelEntry & { url: string })[];
  summary: {
    name: string;
    extent: number;
    extentWhy?: string;
    waterStyle?: string;
    sourceLabel: string;
    biome: BiomeId;
    blenderUsed: boolean;
    notes: string[];
  };
}

export interface JobInfo {
  id: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  stage: string;
  detail: string;
  progress: number;
  startedAt: number;
  result?: RegionResult;
  error?: string;
}

export interface RegionPayload {
  wish: string;
  seed: number;
  tile: { x: number; z: number };
  climate: { temp: number; moist: number; biome: BiomeId; land: boolean; peak: number };
  context: {
    neighbours: { x: number; z: number; rel: string; biome: BiomeId; name: string; source: string; models: string[]; peak: number; land: number; feature: string }[];
    nearbyModels: string[];
    player: { x: number; z: number };
  };
}

export interface AiConfigPatch {
  format?: ApiFormat;
  base_url?: string;
  model?: string;
  /** empty string keeps the stored key; null removes it */
  key?: string | null;
  thinking?: ThinkingMode;
  max_input_tokens?: number;
  max_output_tokens?: number;
  enabled?: boolean;
  allow_blender?: boolean;
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    const err = (data as { error?: string } | null)?.error || `${res.status} ${res.statusText}`;
    throw new Error(err);
  }
  return data as T;
}

export const aiApi = {
  status: () => call<StatusInfo>('GET', '/api/status'),
  saveConfig: (patch: AiConfigPatch) => call<StatusInfo>('PUT', '/api/ai/config', patch),
  test: () => call<{ ok: boolean; model: string; latency_ms: number; message: string }>('POST', '/api/ai/test'),
  startRegion: (payload: RegionPayload) => call<{ job: { id: string } }>('POST', '/api/jobs/region', payload),
  job: (id: string) => call<JobInfo>('GET', `/api/jobs/${encodeURIComponent(id)}`),
  cancel: (id: string) => call<{ ok: boolean }>('DELETE', `/api/jobs/${encodeURIComponent(id)}`),
};

export const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
