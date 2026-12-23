/**
 * Mist Isles — Shared 41-dim Engine Structural Prior Extractor
 */
import { loadCatalog } from '../server/region.mjs';
import { BIOMES, EXTENTS, WATER_STYLES, FEATURES, FLAGS, autoLabel } from './harvest_wiki.mjs';

export { BIOMES, EXTENTS, WATER_STYLES, FEATURES, FLAGS };

let _catalog = null;
function getCatalog() {
  if (!_catalog) _catalog = loadCatalog('/tmp');
  return _catalog;
}

export function computePrior(text) {
  const s = String(text || '').trim();
  const row = autoLabel(s, getCatalog());

  const vec = [];
  for (let i = 0; i < BIOMES.length; i++) vec.push(i === row.biome ? 1 : 0);
  for (let i = 0; i < EXTENTS.length; i++) vec.push(i === row.extent ? 1 : 0);
  for (let i = 0; i < WATER_STYLES.length; i++) vec.push(i === row.water ? 1 : 0);
  for (let i = 0; i < FEATURES.length; i++) vec.push(i === row.feature ? 1 : 0);
  for (let i = 0; i < FLAGS.length; i++) vec.push(row.flags[i]);

  const hasMini = /迷你|袖珍|小小|弹丸|仅容|小块|小礁/.test(s) ? 1 : 0;
  const clauses = s.split(/[，,；;。、\s]+/).filter(Boolean).length;
  vec.push(hasMini, Math.min(1, s.length / 50), Math.min(1, clauses / 5));
  return vec; // 41 dims
}
