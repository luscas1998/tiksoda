import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// O endereço da imagem muda de formato conforme a origem, mas o miolo é sempre o mesmo.
export const iconKey = (url) => String(url || '').split('?')[0].split('/').pop().split('~')[0].replace(/\.\w+$/, '');

// Baixa os ícones pra uma pasta, com o ID do presente no nome. Devolve os que deram certo.
export async function downloadIcons(list, dir, { parallel = 8 } = {}) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const queue = list.filter((g) => /^\d+$/.test(g.id) && /^https:\/\//.test(g.image));
  const done = [];
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let g = queue.shift(); g; g = queue.shift()) {
      try {
        const res = await fetch(g.image, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok || !String(res.headers.get('content-type')).startsWith('image/')) continue;
        writeFileSync(path.join(dir, `${g.id}.webp`), Buffer.from(await res.arrayBuffer()));
        done.push(g);
      } catch { /* sem internet ou imagem fora do ar: fica o endereço do TikTok */ }
    }
  }));
  return done;
}

const firstUrl = (img) => {
  if (!img) return '';
  const list = img.url_list || img.urlList || img.url || [];
  return Array.isArray(list) ? list[0] || '' : String(list);
};

// Procura, em qualquer formato de resposta, objetos que pareçam presentes.
export function extractGifts(json) {
  const found = new Map();
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 8 || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) { node.forEach((n) => walk(n, depth + 1)); return; }
    const coins = node.diamond_count ?? node.diamondCount;
    const id = node.id ?? node.gift_id ?? node.giftId;
    if (coins !== undefined && id !== undefined && node.name) {
      const key = String(id);
      if (!found.has(key)) {
        found.set(key, {
          id: key,
          name: String(node.name),
          coins: Number(coins) || 0,
          image: firstUrl(node.image) || firstUrl(node.icon) || '',
        });
      }
    }
    for (const v of Object.values(node)) walk(v, depth + 1);
  };
  walk(json, 0);
  return [...found.values()].filter((g) => g.name && g.image);
}

// País da live que respondeu (a lista de presentes muda de um país pro outro).
export const regionOf = (raw) => JSON.stringify(raw).match(/room_region[\\"]*:[\\"]*([A-Z]{2})/)?.[1] || '?';
