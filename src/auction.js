import { EventEmitter } from 'node:events';
import { JsonStore } from './store.js';

// Leilão: enquanto o tempo corre, quem mandar mais moedas em presentes ganha.
// Fases: parado → contagem (3, 2, 1) → valendo → apurando → fim → parado
//
// "Apurando" existe porque o presente chega aqui alguns segundos depois de a pessoa
// mandar: sem isso, um lance no último segundo se perderia.

const PREP_MS = 3000;
const GRACE_MS = 3000;
const RESULT_MS = 60_000;
const TOP = 5;

const int = (v, min, max, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const keyOf = (u) => String(u?.id || u?.username || '');
const EMPTY = { phase: 'parado', bids: {}, order: 0 };

export class Auction extends EventEmitter {
  constructor(dataDir, times = {}) {
    super();
    this.times = { prep: PREP_MS, grace: GRACE_MS, result: RESULT_MS, ...times };
    this.store = new JsonStore(dataDir, 'leilao.json', { config: {}, history: [], run: null });
    this.combos = new Map(); // combos em andamento: quanto já foi contado de cada um
    this.timer = null;
    this.run = this.store.data.run || { ...EMPTY };
    this.configure({});
    this.resume();
  }

  get config() { return this.store.data.config; }
  get history() { return this.store.data.history || []; }

  configure(input = {}) {
    const c = { title: 'Leilão', prize: '', seconds: 120, ...this.store.data.config, ...input };
    this.store.data.config = { title: text(c.title, 40) || 'Leilão', prize: text(c.prize, 80), seconds: int(c.seconds, 10, 3600, 120) };
    this.save();
    return this.config;
  }

  save() {
    this.store.data.run = this.run.phase === 'parado' ? null : this.run;
    try { this.store.save(); } catch (err) { console.error('Não consegui salvar o leilão:', err.message); }
  }

  start(input = {}) {
    if (['contagem', 'valendo', 'apurando'].includes(this.run.phase)) throw new Error('Já tem um leilão rolando.');
    const c = this.configure(input);
    const startsAt = Date.now() + this.times.prep;
    this.run = { ...EMPTY, bids: {}, id: String(Date.now()), phase: 'contagem', title: c.title, prize: c.prize, startsAt, endsAt: startsAt + c.seconds * 1000 };
    this.changed();
    this.resume();
  }

  // Agenda a próxima fase. Também serve pra continuar um leilão se o app fechar no meio.
  resume() {
    clearTimeout(this.timer);
    const r = this.run;
    const at = { contagem: r.startsAt, valendo: r.endsAt, apurando: r.endsAt + this.times.grace, fim: r.endedAt + this.times.result }[r.phase];
    if (!at) return;
    this.timer = setTimeout(() => {
      if (r.phase === 'contagem') this.go('valendo');
      else if (r.phase === 'valendo') this.go('apurando');
      else if (r.phase === 'apurando') this.finish();
      else this.clear();
    }, Math.max(0, at - Date.now()));
    this.timer.unref();
  }

  go(phase) { this.run.phase = phase; this.changed(); this.resume(); }

  finish() {
    this.run.endedAt = Date.now();
    this.run.phase = 'fim';
    const [winner] = this.ranking();
    this.store.data.history = [{
      at: Date.now(), title: this.run.title, prize: this.run.prize, winner: winner || null,
      total: this.ranking().reduce((n, b) => n + b.coins, 0), people: this.ranking().length,
    }, ...this.history].slice(0, 20);
    this.changed();
    this.resume();
  }

  // Encerra antes da hora, valendo o placar até aqui.
  end() {
    if (this.run.phase !== 'valendo') throw new Error('O leilão não está valendo agora.');
    this.run.endsAt = Date.now();
    this.go('apurando');
  }

  // Tira da tela (cancela, se ainda estava rolando: não entra no histórico).
  clear() {
    clearTimeout(this.timer);
    this.run = { ...EMPTY, bids: {} };
    this.changed();
  }

  changed() { this.save(); this.emit('state', this.publicState()); }

  // Quanto este evento acrescenta. Combo chega várias vezes com a contagem subindo:
  // conta só a diferença, pra o placar andar durante o combo sem contar em dobro.
  delta(ev) {
    const key = `${keyOf(ev.user)}|${ev.giftId}|${ev.groupId}`;
    const before = this.combos.get(key) || 0;
    if (ev.streaking) {
      this.combos.set(key, Math.max(before, ev.totalCoins));
      if (this.combos.size > 500) this.combos.delete(this.combos.keys().next().value);
    } else this.combos.delete(key);
    return Math.max(0, (ev.totalCoins || 0) - before);
  }

  handle(ev) {
    if (ev.type !== 'gift') return;
    const coins = this.delta(ev);
    const r = this.run;
    const user = keyOf(ev.user);
    if (!coins || !user || !['valendo', 'apurando'].includes(r.phase)) return;
    const leader = this.ranking()[0]?.id;
    const bid = r.bids[user] || { id: user, coins: 0 };
    r.bids[user] = {
      ...bid, coins: bid.coins + coins, order: ++r.order, // empate: ganha quem chegou no valor primeiro
      username: ev.user.username, nickname: ev.user.nickname, avatar: ev.user.avatar || bid.avatar || '',
    };
    const now = this.ranking()[0].id;
    this.emit('bid', { user: r.bids[user], coins, giftName: ev.giftName, giftImage: ev.giftImage || '', leader: now === user, tookLead: now === user && leader !== user });
    this.changed();
  }

  ranking() { return Object.values(this.run.bids).sort((a, b) => b.coins - a.coins || a.order - b.order); }

  publicState() {
    const { phase, title, prize, startsAt, endsAt } = this.run;
    const all = this.ranking();
    return { phase, title, prize, startsAt, endsAt, top: all.slice(0, TOP), people: all.length, total: all.reduce((n, b) => n + b.coins, 0), config: this.config, history: this.history };
  }
}
