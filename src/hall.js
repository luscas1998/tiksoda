import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { JsonStore } from './store.js';
import { plain } from './commands.js';

// Hall da fama: três listas que atravessam as lives e só zeram pelo painel.
//   presentes  o presente mais caro que cada pessoa já mandou, e quantas vezes
//   inscritos  quem fez a inscrição e há quantos meses
//   heartme    quem mais mandou Heart Me
// Conta só as lives do seu @, e nunca os eventos de teste.
export const LISTS = ['presentes', 'inscritos', 'heartme'];
const HEART_ID = '7934';
const TOP = 20;
const PHOTO_MS = 24 * 60 * 60_000;
const MONTH = 30 * 24 * 60 * 60_000;
const EMPTY = { presentes: {}, inscritos: {}, heartme: {} };

const isHeart = (ev) => String(ev.giftId) === HEART_ID || plain(ev.giftName).trim() === 'heart me';

export class HallOfFame extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dir = path.join(dataDir, 'hall-fotos');
    this.store = new JsonStore(dataDir, 'hall.json', EMPTY);
    this.tried = new Map(); // pra não insistir a cada presente quando a foto não abre
    this.reload();
    setInterval(() => this.flush(), 5000).unref();
  }

  reload() { this.data = this.store.data = { ...structuredClone(EMPTY), ...this.store.load() }; }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    try { this.store.save(); } catch (err) { console.error('Não consegui salvar o hall da fama:', err.message); }
  }

  record(ev) {
    if (ev.simulated || ev.streaking) return;
    const id = String(ev.user?.id || ev.user?.username || '');
    if (!id) return;
    const n = Math.max(1, ev.repeatCount || 1);
    const touched = [];
    const person = (list) => {
      const p = this.data[list][id] ||= { since: Date.now() };
      p.username = ev.user.username; p.nickname = ev.user.nickname; p.at = Date.now();
      if (ev.user.avatar) p.avatar = ev.user.avatar;
      touched.push(p);
      return p;
    };
    if (ev.type === 'gift') {
      const best = this.data.presentes[id]?.coins || 0;
      if (ev.coinsEach > 0 && ev.coinsEach >= best) {
        const p = person('presentes');
        const same = p.giftId === String(ev.giftId);
        Object.assign(p, { giftId: String(ev.giftId), giftName: ev.giftName, giftImage: ev.giftImage || p.giftImage || '', coins: ev.coinsEach, count: same ? p.count + n : n });
      }
      if (isHeart(ev)) { const p = person('heartme'); p.count = (p.count || 0) + n; }
    } else if (ev.type === 'sub') {
      const old = this.data.inscritos[id];
      // O TikTok nem sempre manda os meses: aí conta pelo tempo desde o último aviso.
      const guess = old ? old.months + (Date.now() - old.at > MONTH * 0.8 ? 1 : 0) : 1;
      person('inscritos').months = Math.max(ev.months || 0, guess);
    }
    if (!touched.length) return;
    this.dirty = true;
    this.photo(id, touched);
    this.emit('change', this.publicState());
  }

  // O endereço da foto no TikTok vence em poucos dias, e o hall fica: guarda uma cópia no PC.
  async photo(id, people) {
    const { avatar } = people[0];
    const last = Math.max(...LISTS.map((l) => this.data[l][id]?.photoAt || 0));
    const file = `${createHash('sha1').update(id).digest('hex').slice(0, 20)}.img`;
    const done = (at) => { for (const l of LISTS) { const p = this.data[l][id]; if (p) { p.photo = file; p.photoAt = at; } } this.dirty = true; };
    if (Date.now() - last < PHOTO_MS) return done(last);
    if (!/^https:\/\//.test(avatar || '') || Date.now() - (this.tried.get(id) || 0) < 10 * 60_000) return;
    this.tried.set(id, Date.now());
    try {
      const res = await fetch(avatar, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok || !/^image\/(webp|jpeg|png|avif|heic)/.test(res.headers.get('content-type') || '')) return;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > 2_000_000) return;
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
      writeFileSync(path.join(this.dir, file), bytes);
      done(Date.now());
      this.emit('change', this.publicState());
    } catch { /* sem internet: fica o endereço do TikTok */ }
  }

  top(list, by) {
    return Object.values(this.data[list]).sort((a, b) => by(b) - by(a) || (b.count || 0) - (a.count || 0) || a.since - b.since).slice(0, TOP)
      .map(({ username, nickname, avatar, photo, photoAt, giftName, giftImage, coins, count, months }) => ({
        username, nickname, avatar: photo ? `/hall-fotos/${photo}?v=${photoAt}` : avatar || '', giftName, giftImage, coins, count, months,
      }));
  }

  publicState() {
    return { presentes: this.top('presentes', (p) => p.coins), inscritos: this.top('inscritos', (p) => p.months), heartme: this.top('heartme', (p) => p.count) };
  }

  reset(list) {
    if (!LISTS.includes(list)) throw new Error('Lista desconhecida.');
    this.data[list] = {};
    this.dirty = true;
    this.flush();
    this.emit('change', this.publicState());
  }
}
