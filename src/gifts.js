import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { JsonStore } from './store.js';
import { downloadIcons, iconKey } from './giftData.js';

// Catálogo único de presentes: nome, valor e ícone. Vem de três lugares:
//   1. public/presentes: a lista que já acompanha o app (também fica no GitHub);
//   2. "Atualizar lista" em Configurações, que baixa a lista oficial do TikTok;
//   3. os presentes que chegam nas lives.
//
// A lista do TikTok muda de um país pro outro. Por isso guardamos a última de cada país,
// e um presente só é desativado (off) quando não está em nenhuma lista recente nem
// apareceu numa live nos últimos dias. Se ele voltar a aparecer, reativa sozinho.
const DAY = 24 * 60 * 60_000;
const LIST_DAYS = 30;
const SEEN_DAYS = 7;

export class GiftCatalog {
  constructor(dataDir, bundledDir) {
    this.store = new JsonStore(dataDir, 'gifts.json', { gifts: {} });
    this.dir = path.join(dataDir, 'presentes');
    this.pending = false;
    this.fetching = Promise.resolve();
    this.bundled = new Map(); // id -> miolo do endereço do ícone que acompanha o app
    try { this.bundle = JSON.parse(readFileSync(path.join(bundledDir, 'lista.json'), 'utf8')); } catch { this.bundle = { gifts: [], lists: {}, updatedAt: 0 }; }
    for (const g of this.bundle.gifts) this.bundled.set(g.id, iconKey(g.image));
    this.mergeBundle();
  }

  get data() { return this.store.data; }

  // Recarrega do disco (backup restaurado).
  reload() { this.store.data = this.store.load(); this.mergeBundle(); }

  mergeBundle() {
    const d = this.data;
    d.gifts ||= {};
    const newer = this.bundle.updatedAt > (d.importedAt || 0);
    for (const g of this.bundle.gifts) {
      if (!d.gifts[g.id]) d.gifts[g.id] = { ...g };
      else if (newer) { const { off, ...cur } = d.gifts[g.id]; d.gifts[g.id] = { ...cur, ...g }; }
    }
    d.lists ||= {};
    for (const [region, l] of Object.entries(this.bundle.lists || {})) if (!d.lists[region] || d.lists[region].at < l.at) d.lists[region] = l;
    if (newer) d.importedAt = this.bundle.updatedAt;
  }

  learn(ev) {
    if (ev.type !== 'gift' || ev.simulated || !ev.giftId) return;
    const cur = this.data.gifts[ev.giftId];
    const image = ev.giftImage && iconKey(ev.giftImage) !== iconKey(cur?.image) ? ev.giftImage : cur?.image || '';
    const next = { id: ev.giftId, name: ev.giftName || cur?.name || '', coins: ev.coinsEach || cur?.coins || 0, image, seen: Date.now() };
    const same = cur && !cur.off && cur.name === next.name && cur.coins === next.coins && cur.image === next.image;
    if (same && Date.now() - (cur.seen || 0) < DAY) return;
    this.data.gifts[ev.giftId] = next;
    if (!same) this.fetchIcons([next]);
    // Grava no máximo a cada 3 segundos.
    if (!this.pending) {
      this.pending = true;
      setTimeout(() => { this.pending = false; this.store.save(); }, 3000).unref();
    }
  }

  // Lista oficial baixada do TikTok: soma os novos, atualiza valores e desativa os que saíram.
  importMany(list, region = '?', now = Date.now()) {
    const d = this.data;
    let added = 0;
    const valid = list.filter((g) => g.id && g.name);
    for (const g of valid) {
      if (!d.gifts[g.id]) added++;
      d.gifts[g.id] = { ...d.gifts[g.id], ...g };
    }
    d.lists[region] = { at: now, ids: valid.map((g) => g.id) };
    for (const [r, l] of Object.entries(d.lists)) if (now - l.at > LIST_DAYS * DAY) delete d.lists[r];
    const current = new Set(Object.values(d.lists).flatMap((l) => l.ids));
    let removed = 0;
    let back = 0;
    for (const g of Object.values(d.gifts)) {
      const off = !current.has(g.id) && now - (g.seen || 0) > SEEN_DAYS * DAY;
      if (off && !g.off) removed++;
      if (!off && g.off) back++;
      if (off) g.off = true; else delete g.off;
    }
    d.importedAt = now;
    this.store.save();
    this.fetchIcons(valid);
    return { added, removed, back, ...this.summary() };
  }

  // Ícone guardado no PC (não depende do site do TikTok).
  hasIcon(g) {
    const key = iconKey(g.image);
    return !!key && (this.bundled.get(g.id) === key || (this.data.gifts[g.id]?.icon === key && existsSync(path.join(this.dir, `${g.id}.webp`))));
  }

  fetchIcons(list) {
    const missing = list.filter((g) => g.image && !this.hasIcon(g));
    if (!missing.length) return this.fetching;
    this.fetching = this.fetching.then(async () => {
      for (const g of await downloadIcons(missing, this.dir)) if (this.data.gifts[g.id]) this.data.gifts[g.id].icon = iconKey(g.image);
      this.store.save();
    }).catch((err) => console.error('Ícones dos presentes:', err.message));
    return this.fetching;
  }

  imageOf(g) { return g && this.hasIcon(g) ? `/presentes/${g.id}.webp?v=${iconKey(g.image).slice(-8)}` : g?.image || ''; }

  // Completa um presente que chegou na live com o ícone e o valor do catálogo.
  complete(ev) {
    const g = ev.type === 'gift' && this.data.gifts[ev.giftId];
    if (!g) return;
    ev.giftImage = this.imageOf(g) || ev.giftImage;
    if (!ev.coinsEach && g.coins) { ev.coinsEach = g.coins; ev.totalCoins = g.coins * (ev.repeatCount || 1); }
  }

  summary() {
    const all = Object.values(this.data.gifts);
    const off = all.filter((g) => g.off).length;
    return {
      total: all.length - off, off, updatedAt: this.data.importedAt || 0,
      regions: Object.entries(this.data.lists).sort((a, b) => b[1].at - a[1].at).map(([region, l]) => ({ region, at: l.at })),
    };
  }

  list() {
    return Object.values(this.data.gifts)
      .map((g) => ({ id: g.id, name: g.name, coins: g.coins, image: this.imageOf(g), ...(g.off ? { off: true } : {}) }))
      .sort((a, b) => a.coins - b.coins || a.name.localeCompare(b.name));
  }

  get(id) { return this.data.gifts[id]; }
}
