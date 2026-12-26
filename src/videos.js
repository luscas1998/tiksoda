import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { JsonStore } from './store.js';
import { cleanCommands, mainCommand, matchCommand } from './commands.js';
import { WHO_LABEL, clamp, plain, list, whoList, giftOf, keyOf } from './spotify.js';

// Vídeos do YouTube pedidos pelo chat (!video link ou nome).
//
// Nada vai pra tela sozinho: o pedido espera no painel e só entra na fila quando
// o dono da live aceita. Quem toca é o overlay /overlay/video, com o player oficial
// do YouTube; ele avisa em que ponto está e aqui se decide a hora de trocar.
//
// Link funciona sem chave nenhuma. Pra achar pelo nome, o YouTube exige uma chave
// gratuita do Google; sem ela o pedido chega só com o nome e o dono cola o link.

const LOAD_MS = 40_000;          // não começou em 40 s (rede, vídeo bloqueado): passa pro próximo
const RESTORE_MS = 30 * 60_000;  // fila salva há mais tempo que isso não volta ao abrir o app

const DEFAULTS = {
  enabled: true,
  command: '!video',
  who: ['todos'],
  minCoins: 1,
  cooldown: 120,
  maxPerUser: 1,
  maxQueue: 20,            // esperando aprovação + na fila
  maxSeconds: 120,         // o vídeo sai da tela depois desse tempo
  blockedWords: '',
  ignoredUsers: '',
  skipEnabled: true,
  skipCommand: '!pular',
  skipVotes: 3,
  modsSkip: true,
  prioEnabled: true,
  prioGift: null,          // { giftId, giftName, image }: passa na frente
  pauseMusic: true,        // pausa o Spotify enquanto o vídeo toca
  volume: 60,
};

const ERRORS = {
  2: 'o link está errado', 5: 'o player não conseguiu tocar', 100: 'o vídeo não existe mais ou é privado',
  101: 'o dono do vídeo não deixa tocar fora do YouTube', 150: 'o dono do vídeo não deixa tocar fora do YouTube',
  153: 'o YouTube não reconheceu o overlay',
};

const seconds = (t) => {
  if (/^\d+s?$/.test(t || '')) return parseInt(t, 10);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t || '');
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
};
const isoSeconds = (d) => {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
};

// Acha um link do YouTube no texto. Devolve { id, start, vertical } ou null.
export function parseLink(text) {
  for (const word of String(text || '').split(/\s+/)) {
    if (!/youtu/i.test(word)) continue;
    let u;
    try { u = new URL(/^https?:\/\//i.test(word) ? word : `https://${word}`); } catch { continue; }
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    const parts = u.pathname.split('/').filter(Boolean);
    let id = '';
    if (host === 'youtu.be') id = parts[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = ['shorts', 'live', 'embed'].includes(parts[0]) ? parts[1] : u.searchParams.get('v');
    if (/^[\w-]{11}$/.test(id || '')) return { id, start: seconds(u.searchParams.get('t') || u.searchParams.get('start')), vertical: parts[0] === 'shorts' };
  }
  return null;
}

export class Videos extends EventEmitter {
  constructor(dataDir) {
    super();
    this.store = new JsonStore(dataDir, 'videos.json', DEFAULTS);
    this.secret = new JsonStore(dataDir, 'videos-chave.json', {}); // fora do backup, de propósito
    this.saved = new JsonStore(dataDir, 'videos-fila.json', {});
    const fresh = Date.now() - (this.saved.data.at || 0) < RESTORE_MS ? this.saved.data : {};
    this.requests = fresh.requests || []; // esperando o dono aceitar
    this.queue = fresh.queue || [];       // aceitos, esperando tocar
    this.wallets = this.saved.data.wallets || {};
    this.seq = Math.max(0, ...[...this.requests, ...this.queue].map((p) => p.order || 0));
    this.now = null;
    this.votes = new Map();
    this.lastByUser = new Map();
    this.players = 0;     // overlays de vídeo abertos
    this.lastError = '';
    this.history = [];
    this.chain = Promise.resolve();
    this.update({});
  }

  get config() { return this.store.data; }

  update(input = {}) {
    const c = { ...DEFAULTS, ...this.store.data, ...input };
    this.store.data = {
      enabled: c.enabled !== false,
      command: cleanCommands(c.command, '!video'),
      who: whoList(c.who),
      minCoins: clamp(c.minCoins, 1, 1_000_000, 1),
      cooldown: clamp(c.cooldown, 0, 3600, 120),
      maxPerUser: clamp(c.maxPerUser, 1, 20, 1),
      maxQueue: clamp(c.maxQueue, 1, 50, 20),
      maxSeconds: clamp(c.maxSeconds, 10, 1800, 120),
      blockedWords: String(c.blockedWords || '').slice(0, 2000),
      ignoredUsers: String(c.ignoredUsers || '').slice(0, 2000),
      skipEnabled: c.skipEnabled !== false,
      skipCommand: cleanCommands(c.skipCommand, '!pular'),
      skipVotes: clamp(c.skipVotes, 1, 50, 3),
      modsSkip: c.modsSkip !== false,
      prioEnabled: c.prioEnabled !== false,
      prioGift: giftOf(c.prioGift),
      pauseMusic: c.pauseMusic !== false,
      volume: clamp(c.volume, 0, 100, 60),
    };
    this.store.save();
    this.emitState();
    return this.config;
  }

  get hasKey() { return !!this.secret.data.key; }
  async setKey(key) {
    key = String(key || '').trim();
    if (key) {
      if (!/^[\w-]{20,80}$/.test(key)) throw new Error('Essa chave não parece certa. Copie de novo do site do Google.');
      await this.google('videos', { part: 'id', id: 'jNQXAC9IVRw' }, key); // confere antes de guardar
    }
    this.secret.data = key ? { key } : {};
    this.secret.save();
    this.emitState();
  }

  publicState() {
    const c = this.config;
    return {
      now: this.now, requests: this.requests, queue: this.queue, hasKey: this.hasKey,
      overlay: this.players > 0, error: this.lastError, volume: c.volume, maxSeconds: c.maxSeconds,
      votes: { count: this.votes.size, needed: c.skipVotes, command: mainCommand(c.skipCommand), open: c.skipEnabled },
      offer: {
        command: c.enabled ? mainCommand(c.command) : '',
        who: c.who.includes('todos') ? '' : this.whoText(),
        gift: c.enabled && c.prioEnabled ? c.prioGift : null,
      },
    };
  }

  emitState() { this.flush(); this.emit('state', this.publicState()); }

  // O fura-fila é presente que a pessoa pagou: fica no disco. O que está tocando volta pro começo da fila.
  flush() {
    if (!this.requests) return;
    const queue = this.now ? [this.itemOf(this.now), ...this.queue] : this.queue;
    const data = { requests: this.requests, queue, wallets: this.wallets };
    const text = JSON.stringify(data);
    if (text === this.lastSaved) return;
    this.lastSaved = text;
    this.saved.data = { at: Date.now(), ...data };
    try { this.saved.save(); } catch (err) { console.error('Não consegui salvar a fila de vídeos:', err.message); }
  }

  itemOf({ state, pos, duration, paused, muted, ...item }) { return item; }

  resetForNewLive() { this.requests = []; this.queue = []; this.wallets = {}; this.emitState(); }

  log(entry) {
    const r = { at: Date.now(), ...entry };
    this.history.push(r);
    if (this.history.length > 40) this.history.shift();
    this.emit('log', r);
    return r;
  }

  // ---------- YouTube ----------
  async google(what, query, key = this.secret.data.key) {
    // A chave vai no cabeçalho pra não aparecer em endereço nem em mensagem de erro.
    const res = await fetch(`https://www.googleapis.com/youtube/v3/${what}?${new URLSearchParams(query)}`, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(10_000) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    const reason = data?.error?.errors?.[0]?.reason || data?.error?.details?.[0]?.reason || '';
    if (/quota|rateLimit/i.test(reason) || res.status === 429) throw new Error('As buscas de hoje acabaram. Link continua funcionando.');
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason)) throw new Error('Falta ativar a "YouTube Data API v3" no site do Google.');
    if (res.status === 400 || res.status === 403) throw new Error('O Google não aceitou a chave.');
    throw new Error(`O YouTube respondeu ${res.status}.`);
  }

  async details(ids) {
    const data = await this.google('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') });
    return (data.items || []).map((v) => ({
      id: v.id, title: v.snippet?.title || '', author: v.snippet?.channelTitle || '',
      image: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, length: isoSeconds(v.contentDetails?.duration), start: 0, vertical: false,
      blocked: v.status?.embeddable === false ? ERRORS[101] : v.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted' ? 'vídeo com restrição de idade' : '',
    }));
  }

  // Link -> dados do vídeo. Sem chave usa o endereço público do YouTube (oEmbed), que não informa a duração.
  async byLink(link) {
    if (this.hasKey) {
      let found = null;
      try { found = await this.details([link.id]); } catch { /* chave com problema ou sem cota: segue sem ela */ }
      if (found) {
        if (!found[0]) throw new Error(ERRORS[100]);
        if (found[0].blocked) throw new Error(found[0].blocked);
        return { ...found[0], start: link.start, vertical: link.vertical };
      }
    }
    let res;
    try {
      res = await fetch(`https://www.youtube.com/oembed?${new URLSearchParams({ url: `https://www.youtube.com/watch?v=${link.id}`, format: 'json' })}`, { signal: AbortSignal.timeout(10_000) });
    } catch { throw new Error('não consegui falar com o YouTube'); }
    if (res.status === 401 || res.status === 403) throw new Error('vídeo privado ou que não toca fora do YouTube');
    if (res.status === 400 || res.status === 404) throw new Error(ERRORS[100]);
    if (!res.ok) throw new Error(`o YouTube respondeu ${res.status}`);
    const d = await res.json();
    return { id: link.id, title: d.title || '', author: d.author_name || '', image: `https://i.ytimg.com/vi/${link.id}/mqdefault.jpg`, length: 0, start: link.start, vertical: link.vertical };
  }

  async byName(text) {
    const found = await this.google('search', { part: 'id', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', safeSearch: 'strict', regionCode: 'BR', maxResults: '5', q: text.slice(0, 100) });
    const ids = (found.items || []).map((i) => i.id?.videoId).filter(Boolean);
    if (!ids.length) return null;
    const vids = await this.details(ids);
    return ids.map((id) => vids.find((v) => v.id === id)).find((v) => v && !v.blocked && !this.blockReason(v)) || null;
  }

  blockReason(v, query = '') {
    const words = list(this.config.blockedWords);
    const hay = plain(`${v?.title || ''} ${v?.author || ''} ${query}`);
    return words.some((w) => hay.includes(w)) ? 'palavra bloqueada' : '';
  }

  // ---------- pedidos ----------
  whoText() { return this.config.who.map((w) => WHO_LABEL[w]).join(' ou '); }
  allowed(user, coinsOf) {
    const { who, minCoins } = this.config;
    return who.includes('todos') || who.some((w) => (w === 'presente' ? coinsOf(user) >= minCoins : !!user?.roles?.[w]));
  }
  isOf(item, user) { return !!item.user && keyOf(item.user) === keyOf(user); }
  credit(user, n) {
    const k = keyOf(user);
    this.wallets[k] = (this.wallets[k] || 0) + n;
    if (this.wallets[k] <= 0) delete this.wallets[k];
  }
  sort() { for (const l of [this.requests, this.queue]) l.sort((a, b) => (b.level - a.level) || (a.order - b.order)); }
  repeated(id) { return this.now?.video.id === id || this.queue.some((p) => p.video.id === id); }

  // Devolve true quando a mensagem era pra cá (aí o Spotify não conta o mesmo !pular).
  handle(ev, coinsOf) {
    if (ev.type === 'gift') { this.gift(ev); return false; }
    if (ev.type !== 'chat') return false;
    const c = this.config;
    const query = c.enabled ? matchCommand(ev.comment, c.command) : null;
    if (query !== null) {
      if (query) this.chain = this.chain.then(() => this.request(query, ev, coinsOf)).catch((err) => console.error('Pedido de vídeo:', err.message));
      return true;
    }
    if (this.now && c.skipEnabled && matchCommand(ev.comment, c.skipCommand) !== null) { this.vote(ev.user); return true; }
    return false;
  }

  async request(query, ev, coinsOf = () => 0) {
    const c = this.config;
    const { user } = ev;
    const fail = (reason, video = null) => this.log({ ok: false, user, query, video, reason });
    if (list(c.ignoredUsers).includes(plain(user?.username))) return fail('usuário ignorado');
    const paid = () => c.prioEnabled && !!c.prioGift && this.wallets[keyOf(user)] > 0;
    if (!paid()) {
      if (!this.allowed(user, coinsOf)) return fail(`só ${this.whoText()} podem pedir`);
      const wait = c.cooldown * 1000 - (Date.now() - (this.lastByUser.get(keyOf(user)) || 0));
      if (wait > 0 && !ev.simulated) return fail(`espere ${Math.ceil(wait / 1000)} s pra pedir de novo`);
      if ([...this.requests, ...this.queue].filter((p) => this.isOf(p, user)).length >= c.maxPerUser) return fail(`já tem ${c.maxPerUser} pedido(s) esperando`);
      if (this.requests.length + this.queue.length >= c.maxQueue) return fail('fila cheia');
    }
    if (this.blockReason(null, query)) return fail('palavra bloqueada');

    let video = null;
    const link = parseLink(query);
    if (link) {
      try { video = await this.byLink(link); } catch (err) { return fail(err.message); }
    } else if (/https?:\/\/|www\./i.test(query)) return fail('só link do YouTube');
    else if (this.hasKey) {
      try {
        video = await this.byName(query);
        if (!video) return fail('não achei esse vídeo');
        this.lastError = '';
      } catch (err) { this.lastError = err.message; } // sem busca: chega só com o nome
    }
    if (video) {
      const why = this.blockReason(video);
      if (why) return fail(why, video);
      if (this.repeated(video.id) || this.requests.some((p) => p.video?.id === video.id)) return fail('já foi pedido', video);
    }
    const level = paid() ? 1 : 0;
    if (level) this.credit(user, -1);
    const item = { uid: randomBytes(6).toString('hex'), user, query: query.slice(0, 200), video, level, order: ++this.seq, at: Date.now() };
    this.requests.push(item);
    this.sort();
    this.lastByUser.set(keyOf(user), Date.now());
    if (this.lastByUser.size > 2000) this.lastByUser.clear();
    this.emit('request', { user, level });
    this.emitState();
    return this.log({ ok: true, user, query, video, reason: 'esperando você aceitar' });
  }

  // O dono aceita. "link" troca (ou define) o vídeo, pra pedido que chegou só com o nome.
  async approve(uid, link = '') {
    const item = this.requests.find((p) => p.uid === uid);
    if (!item) throw new Error('Esse pedido não está mais esperando.');
    let video = item.video;
    if (link) {
      const l = parseLink(link);
      if (!l) throw new Error('Cole um link do YouTube.');
      video = await this.byLink(l);
    }
    if (!video) throw new Error('Cole o link do vídeo primeiro.');
    if (!this.requests.includes(item)) return; // dois cliques seguidos
    if (this.repeated(video.id)) throw new Error('Esse vídeo já está na fila.');
    this.requests = this.requests.filter((p) => p !== item);
    this.queue.push({ ...item, video });
    this.sort();
    this.emit('approved', { user: item.user, video });
    this.log({ ok: true, user: item.user, query: item.query, video, reason: 'aceito' });
    this.advance();
    this.emitState();
  }

  // Recusar ou tirar da fila devolve o fura-fila que a pessoa usou.
  remove(uid) {
    const item = [...this.requests, ...this.queue].find((p) => p.uid === uid);
    if (!item) throw new Error('Esse pedido não está mais na lista.');
    const waiting = this.requests.includes(item);
    this.requests = this.requests.filter((p) => p !== item);
    this.queue = this.queue.filter((p) => p !== item);
    if (item.level && item.user && !item.byPanel) this.credit(item.user, 1);
    this.log({ ok: false, user: item.user, query: item.query, video: item.video, reason: waiting ? 'recusado' : 'tirado da fila' });
    this.emitState();
  }

  // ⭐ do painel: passa na frente sem gastar presente de ninguém.
  promote(uid) {
    const item = this.queue.find((p) => p.uid === uid);
    if (!item) throw new Error('Esse pedido não está mais na fila.');
    if (!item.level) { item.level = 1; item.byPanel = true; item.order = ++this.seq; this.sort(); this.emitState(); }
  }

  // Vídeo que o próprio dono põe: já entra aceito.
  async add(text) {
    const link = parseLink(text);
    if (!link && !this.hasKey) throw new Error('Cole um link do YouTube.');
    const video = link ? await this.byLink(link) : await this.byName(text);
    if (!video) throw new Error('Não achei esse vídeo.');
    if (this.repeated(video.id)) throw new Error('Esse vídeo já está na fila.');
    this.queue.push({ uid: randomBytes(6).toString('hex'), user: null, query: text.slice(0, 200), video, level: 0, order: ++this.seq, at: Date.now() });
    this.sort();
    this.advance();
    this.emitState();
    return video;
  }

  clear() {
    for (const p of [...this.requests, ...this.queue]) if (p.level && p.user && !p.byPanel) this.credit(p.user, 1);
    this.requests = []; this.queue = [];
    this.emitState();
  }

  gift(ev) {
    const c = this.config;
    const g = c.prioGift;
    if (ev.streaking || !c.enabled || !c.prioEnabled || !g || !keyOf(ev.user) || list(c.ignoredUsers).includes(plain(ev.user.username))) return;
    if (g.giftId ? g.giftId !== String(ev.giftId) : plain(g.giftName) !== plain(ev.giftName)) return;
    this.credit(ev.user, Math.max(1, ev.repeatCount || 1));
    let used = 0;
    while (this.wallets[keyOf(ev.user)] > 0) {
      const item = [...this.queue, ...this.requests].find((p) => this.isOf(p, ev.user) && !p.level);
      if (!item) break;
      item.level = 1; item.order = ++this.seq;
      this.credit(ev.user, -1);
      used += 1;
    }
    this.sort();
    this.emit('boost', { user: ev.user, saved: !used });
    this.log({ ok: true, boost: true, user: ev.user, reason: used ? 'furou a fila' : 'ganhou um fura-fila' });
    this.emitState();
  }

  // ---------- o que está na tela ----------
  setPlayers(n) {
    if (n === this.players) return;
    this.players = n;
    clearTimeout(this.freeTimer);
    // Overlay fechado no meio: devolve a música. A espera é pra recarregar o overlay não mexer nela.
    if (!n) { clearTimeout(this.loadTimer); this.freeTimer = setTimeout(() => this.emit('free'), 5000); this.freeTimer.unref(); }
    else if (this.now && !this.now.paused) this.waitLoad();
    this.advance();
    this.emitState();
  }

  waitLoad() {
    clearTimeout(this.loadTimer);
    const { uid } = this.now;
    this.now.state = 'carregando';
    this.loadTimer = setTimeout(() => { if (this.now?.uid === uid && this.now.state === 'carregando' && !this.now.paused) this.finish('não carregou'); }, LOAD_MS);
    this.loadTimer.unref();
  }

  advance() {
    if (this.now || !this.players || !this.queue.length || this.gap) return;
    const item = this.queue.shift();
    this.votes.clear();
    this.now = { ...item, state: 'carregando', pos: item.video.start || 0, duration: item.video.length || 0, paused: false, muted: false };
    this.waitLoad();
  }

  // Aviso do overlay. Aviso atrasado de um vídeo que já saiu é ignorado.
  report({ uid, state, pos, duration, muted, error } = {}) {
    const n = this.now;
    if (!n || n.uid !== uid) return;
    if (error) return this.finish(ERRORS[error] || `erro ${Number(error) || ''} do YouTube`, true);
    if (state === 'fim') return this.finish('acabou');
    if (Number.isFinite(pos)) n.pos = Math.max(n.pos, pos);
    if (Number.isFinite(duration) && duration > 0) n.duration = duration;
    const changed = n.muted !== !!muted || (state === 'tocando' && n.state !== 'tocando');
    n.muted = !!muted;
    if (state === 'tocando') {
      if (n.state !== 'tocando') { clearTimeout(this.loadTimer); clearTimeout(this.freeTimer); this.emit('playing'); }
      n.state = 'tocando';
    }
    if (n.pos - (n.video.start || 0) >= this.config.maxSeconds) return this.finish('tempo máximo');
    if (changed) this.emitState();
  }

  finish(reason, failed = false) {
    const n = this.now;
    if (!n) return;
    clearTimeout(this.loadTimer);
    failed ||= reason === 'não carregou';
    if (failed && n.level && n.user && !n.byPanel) this.credit(n.user, 1);
    this.now = null;
    this.votes.clear();
    this.log({ ok: !failed, user: n.user, query: n.query, video: n.video, reason });
    this.emit('finished', { reason, failed });
    // Uma pausa curta entre um vídeo e outro, pro overlay limpar a tela.
    this.gap = setTimeout(() => { this.gap = null; this.advance(); if (this.now) this.emitState(); else this.emit('free'); }, 1000);
    this.gap.unref();
    this.emitState();
  }

  control(action) {
    if (!this.now) throw new Error('Nenhum vídeo na tela.');
    if (action === 'pular') return this.finish('pulado por você');
    this.now.paused = action === 'pausar';
    if (this.now.paused) clearTimeout(this.loadTimer);
    else this.waitLoad();
    this.emitState();
  }

  vote(user) {
    const c = this.config;
    if (list(c.ignoredUsers).includes(plain(user?.username))) return;
    const mod = c.modsSkip && user?.roles?.moderador;
    if (!mod && this.votes.has(keyOf(user))) return;
    this.votes.set(keyOf(user), user);
    this.emit('vote', { user, count: this.votes.size, needed: c.skipVotes, byMod: !!mod });
    if (mod || this.votes.size >= c.skipVotes) this.finish(mod ? 'moderador pulou' : `pulado com ${this.votes.size} voto(s)`);
    else this.emitState();
  }
}
