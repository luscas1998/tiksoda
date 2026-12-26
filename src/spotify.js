import { EventEmitter } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import { JsonStore } from './store.js';
import { cleanCommands, mainCommand, matchCommand } from './commands.js';

// Spotify: o chat pede música (!musica nome), pula por votação (!pular) e o
// overlay /overlay/musica mostra o que está tocando.
//
// Usa a API oficial do Spotify com o login da própria conta (PKCE, sem senha
// guardada no app). Pôr música na fila e pular só funciona com Premium.
// O login fica salvo em spotify-login.json (fora do backup, de propósito).
//
// A fila de pedidos mora aqui, não no Spotify: a API dele não deixa mudar a ordem
// nem tirar música da fila. Só a próxima é mandada, perto do fim da atual.
//
// Dois presentes escolhidos no painel: um fura a fila (nível 1) e o especial põe a
// música no topo e a protege do !pular (nível 2).

const API = 'https://api.spotify.com/v1';
const ACCOUNTS = 'https://accounts.spotify.com';
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state user-read-private';

// Quem pode: 'todos' libera geral; senão basta a pessoa ser de um dos grupos marcados.
export const WHO = ['todos', 'seguidor', 'amigo', 'fa', 'assinante', 'moderador', 'presente'];
export const WHO_LABEL = {
  seguidor: 'seguidores', amigo: 'amigos', fa: 'fã-clube (Heart Me)', assinante: 'assinantes', moderador: 'moderadores', presente: 'quem mandou presente',
};

const NORMAL = 0;
const PRIORIDADE = 1;
const PROTEGIDA = 2;
const LEAD_MS = 20_000;          // manda a próxima pro Spotify quando faltam 20 s
const RESTORE_MS = 30 * 60_000;  // fila salva há mais tempo que isso não volta ao abrir o app

const DEFAULTS = {
  clientId: '',
  enabled: true,
  command: '!musica',
  who: ['todos'],
  minCoins: 1,
  cooldown: 120,           // segundos entre pedidos da mesma pessoa
  maxPerUser: 2,           // pedidos da mesma pessoa esperando na fila
  maxQueue: 10,            // pedidos esperando no total
  maxMinutes: 8,           // música mais longa que isso não entra
  playMode: 'agora',       // 'agora': pedido corta a música da playlist e toca na hora · 'fila': espera a atual acabar
  blockExplicit: false,
  blockedWords: '',
  ignoredUsers: '',
  skipEnabled: true,
  skipCommand: '!pular',
  skipWho: ['todos'],
  skipVotes: 3,            // votos pra pular (1 = pula na hora)
  modsSkip: true,          // moderador pula direto, sem votação
  onlyRequestedSkip: false, // !pular só vale em música pedida pelo chat
  prioEnabled: true,       // um presente fura a fila
  prioGift: null,          // { giftId, giftName, image }
  prioVotes: null,         // votos pra pular a música que furou a fila (null: ainda não escolhido)
  superEnabled: true,      // presente especial: topo da fila + proteção do !pular
  superGift: null,         // { giftId, giftName, image }
  superVotes: null,        // votos pra pular a do presente especial, depois do tempo protegido
  superSeconds: 90,        // tempo tocando sem aceitar !pular
  sounds: { pedido: true, voto: true, pular: true, furafila: true, especial: true }, // efeitos do overlay
  soundVolume: 70,
};

export const clamp = (n, min, max, def) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
};
export const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
export const list = (s) => String(s || '').split(/[,\n]/).map((w) => plain(w).replace(/^@/, '').trim()).filter(Boolean);
export const whoList = (v) => {
  const arr = (Array.isArray(v) ? v : [v]).filter((x) => WHO.includes(x));
  return arr.length && !arr.includes('todos') ? arr : ['todos'];
};
export const giftOf = (g) => {
  const giftId = String(g?.giftId || '').trim().slice(0, 40);
  const giftName = String(g?.giftName || '').trim().slice(0, 80);
  return giftId || giftName ? { giftId, giftName, image: String(g.image || '').slice(0, 500) } : null;
};
export const keyOf = (user) => String(user?.id || plain(user?.username));
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function trackOf(t) {
  if (!t) return null;
  return {
    id: t.id,
    altId: t.linked_from?.id || '',  // o Spotify às vezes toca outra edição da mesma faixa
    uri: t.uri,
    name: t.name || '',
    artists: (t.artists || []).map((a) => a.name).join(', '),
    album: t.album?.name || '',
    image: t.album?.images?.[1]?.url || t.album?.images?.[0]?.url || '',
    durationMs: t.duration_ms || 0,
    explicit: !!t.explicit,
  };
}

const sameTrack = (a, b) => a.id === b.id || (!!b.altId && a.id === b.altId) || (a.name === b.name && a.artists === b.artists);

export class Spotify extends EventEmitter {
  constructor(dataDir, port) {
    super();
    this.store = new JsonStore(dataDir, 'spotify.json', DEFAULTS);
    this.login = new JsonStore(dataDir, 'spotify-login.json', {});
    this.redirectUri = `http://127.0.0.1:${port}/api/spotify/callback`;
    this.access = null;           // { token, expiresAt }
    this.pkce = null;             // { verifier, state }
    this.account = null;          // { name, premium: true | false | null (não informado) }
    this.now = null;              // o que está tocando
    this.saved = new JsonStore(dataDir, 'musica-fila.json', {});
    const fresh = Date.now() - (this.saved.data.at || 0) < RESTORE_MS;
    this.pending = fresh ? this.saved.data.pending || [] : []; // pedidos esperando tocar, já na ordem
    this.wallets = this.saved.data.wallets || {};              // presentes de cada pessoa nesta live
    this.seq = this.pending.length;
    this.skipJob = null;
    this.sending = null;
    this.retryAt = 0;
    this.votes = new Map();       // quem já votou pra pular a música atual (id -> pessoa)
    this.shieldTries = new Set(); // quem tentou pular a música protegida (avisa uma vez só)
    this.lastByUser = new Map();
    this.chain = Promise.resolve();
    this.pollTimer = null;
    this.lastError = '';
    this.history = [];             // últimos pedidos e votos (pro painel)
    this.update({});
    if (this.connected) this.startPolling();
  }

  get config() { return this.store.data; }
  // Login feito com uma versão antiga (sem todas as permissões): precisa conectar de novo.
  get needsReconnect() {
    const granted = this.login.data.scope;
    return this.connected && (granted === '' || (!!granted && SCOPES.split(' ').some((x) => !granted.split(' ').includes(x))));
  }

  get connected() { return !!(this.config.clientId && this.login.data.refreshToken); }

  update(input = {}) {
    const c = { ...DEFAULTS, ...this.store.data, ...input };
    // Até a 0.13.1 era só "o dobro" ou "igual": quem atualiza começa com o mesmo número de votos.
    const skipVotes = clamp(c.skipVotes, 1, 50, 3);
    const paidVotes = skipVotes * (c.prioDoubleVotes === false ? 1 : 2);
    this.store.data = {
      clientId: String(c.clientId || '').trim().replace(/[^a-zA-Z0-9]/g, '').slice(0, 64),
      enabled: c.enabled !== false,
      command: cleanCommands(c.command, '!musica'),
      who: whoList(c.who),
      minCoins: clamp(c.minCoins, 1, 1_000_000, 1),
      cooldown: clamp(c.cooldown, 0, 3600, 120),
      maxPerUser: clamp(c.maxPerUser, 1, 20, 2),
      maxQueue: clamp(c.maxQueue, 1, 50, 10),
      maxMinutes: clamp(c.maxMinutes, 1, 60, 8),
      blockExplicit: !!c.blockExplicit,
      blockedWords: String(c.blockedWords || '').slice(0, 2000),
      ignoredUsers: String(c.ignoredUsers || '').slice(0, 2000),
      skipEnabled: c.skipEnabled !== false,
      skipCommand: cleanCommands(c.skipCommand, '!pular'),
      skipWho: whoList(c.skipWho),
      skipVotes,
      modsSkip: c.modsSkip !== false,
      onlyRequestedSkip: !!c.onlyRequestedSkip,
      playMode: c.playMode === 'fila' ? 'fila' : 'agora',
      prioEnabled: c.prioEnabled !== false,
      prioGift: giftOf(c.prioGift),
      prioVotes: clamp(c.prioVotes || paidVotes, 1, 100, paidVotes),
      superEnabled: c.superEnabled !== false,
      superGift: giftOf(c.superGift),
      superVotes: clamp(c.superVotes || paidVotes, 1, 100, paidVotes),
      superSeconds: clamp(c.superSeconds, 10, 600, 90),
      sounds: Object.fromEntries(Object.keys(DEFAULTS.sounds).map((k) => [k, c.sounds?.[k] !== false])),
      soundVolume: clamp(c.soundVolume, 0, 100, 70),
    };
    this.store.save();
    this.emitState();
    return this.config;
  }

  publicState() {
    return {
      connected: this.connected,
      account: this.account,
      now: this.now,
      pending: this.pending,
      votes: {
        count: this.votes.size, needed: this.votesNeeded(), command: mainCommand(this.config.skipCommand),
        users: [...this.votes.values()].map((u) => ({ nickname: u?.nickname || '', username: u?.username || '', avatar: u?.avatar || '' })),
        open: this.config.skipEnabled && !!this.now && (!this.config.onlyRequestedSkip || !!this.now.requested),
      },
      offer: {
        command: this.config.enabled ? mainCommand(this.config.command) : '',
        skipCommand: this.config.skipEnabled ? mainCommand(this.config.skipCommand) : '',
        // Quem pode, em texto; vazio = todo mundo.
        who: this.config.who.includes('todos') ? '' : this.whoText(this.config.who),
        skipWho: this.config.skipWho.includes('todos') ? '' : this.whoText(this.config.skipWho),
        prioGift: this.config.enabled && this.prioOn ? this.config.prioGift : null,
        gift: this.config.enabled && this.superOn ? this.config.superGift : null,
        seconds: this.config.superSeconds,
      },
      sounds: this.config.sounds,
      soundVolume: this.config.soundVolume,
      error: this.lastError,
      needsReconnect: this.needsReconnect,
    };
  }

  emitState() { this.flush(); this.emit('state', this.publicState()); }

  // Presente é dinheiro da pessoa: fila e fura-filas ficam no disco se o app fechar no meio da live.
  flush() {
    if (!this.pending) return;
    const text = JSON.stringify([this.pending, this.wallets]);
    if (text === this.lastSaved) return;
    this.lastSaved = text;
    this.saved.data = { at: Date.now(), pending: this.pending, wallets: this.wallets };
    try { this.saved.save(); } catch (err) { console.error('Não consegui salvar a fila de música:', err.message); }
  }

  resetForNewLive() {
    this.pending = this.pending.filter((p) => p.sent);
    this.wallets = {};
    this.emitState();
  }

  get prioOn() { return this.config.prioEnabled && !!this.config.prioGift; }
  get superOn() { return this.config.superEnabled && !!this.config.superGift; }

  votesNeeded() {
    const { skipVotes, prioVotes, superVotes } = this.config;
    return { [PRIORIDADE]: prioVotes, [PROTEGIDA]: superVotes }[this.now?.level] || skipVotes;
  }

  // Em que ponto da música estamos agora (o Spotify só é consultado a cada poucos segundos).
  progress() { return this.now ? this.now.progressMs + (this.now.isPlaying ? Date.now() - this.now.at : 0) : 0; }
  shieldLeft() { return this.now?.shieldUntilMs ? Math.max(0, this.now.shieldUntilMs - this.progress()) : 0; }

  // ---------- login ----------
  setClientId(id) {
    const before = this.config.clientId;
    this.update({ clientId: id });
    if (before !== this.config.clientId) this.logout();
    return this.config.clientId;
  }

  authUrl() {
    if (!this.config.clientId) throw new Error('Cole o Client ID do seu app do Spotify primeiro.');
    const verifier = b64url(randomBytes(48));
    const state = b64url(randomBytes(12));
    this.pkce = { verifier, state };
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      scope: SCOPES,
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: b64url(createHash('sha256').update(verifier).digest()),
      state,
    });
    return `${ACCOUNTS}/authorize?${q}`;
  }

  async callback(code, state) {
    if (!this.pkce || state !== this.pkce.state) throw new Error('O login expirou. Clique em "Conectar Spotify" de novo.');
    const verifier = this.pkce.verifier;
    this.pkce = null;
    await this.token({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: verifier });
    await this.loadAccount();
    this.startPolling();
  }

  logout() {
    this.login.data = {};
    this.login.save();
    this.access = null;
    this.account = null;
    this.now = null;
    this.stopPolling();
    this.emitState();
  }

  async token(params) {
    const res = await fetch(`${ACCOUNTS}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.config.clientId, ...params }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.error === 'invalid_grant' && params.grant_type === 'refresh_token') {
        this.logout();
        throw new Error('O login do Spotify expirou. Conecte de novo na aba Música.');
      }
      if (data.error === 'invalid_client') throw new Error('Client ID inválido. Confira o que você copiou do site do Spotify.');
      throw new Error(data.error_description || data.error || `Spotify respondeu ${res.status}`);
    }
    this.access = { token: data.access_token, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
    if (data.refresh_token || data.scope) {
      this.login.data = { ...this.login.data, ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}), ...(data.scope ? { scope: data.scope } : {}) };
      this.login.save();
    }
  }

  async accessToken() {
    if (this.access && Date.now() < this.access.expiresAt) return this.access.token;
    if (!this.connected) throw new Error('Conecte o Spotify na aba Música.');
    if (!this.refreshing) {
      this.refreshing = this.token({ grant_type: 'refresh_token', refresh_token: this.login.data.refreshToken })
        .finally(() => { this.refreshing = null; });
    }
    await this.refreshing;
    return this.access.token;
  }

  async api(method, path, { query, body, retry = true } = {}) {
    const url = `${API}${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && retry) { this.access = null; return this.api(method, path, { query, body, retry: false }); }
    if (res.status === 429 && retry) {
      const wait = Math.min(30, Number(res.headers.get('retry-after')) || 2);
      await new Promise((r) => setTimeout(r, wait * 1000));
      return this.api(method, path, { query, body, retry: false });
    }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = data?.error?.reason || '';
      const msg = data?.error?.message || '';
      if (reason === 'NO_ACTIVE_DEVICE' || (res.status === 404 && /device/i.test(msg))) throw new Error('Nenhum Spotify tocando. Abra o Spotify no PC e dê play numa música.');
      if (reason === 'PREMIUM_REQUIRED') throw new Error('Pôr na fila e pular só funciona com Spotify Premium.');
      if (/scope/i.test(msg)) {
        this.login.data = { ...this.login.data, scope: '' };
        throw new Error('Falta permissão no login do Spotify. Na aba Música, clique em Desconectar e depois em Conectar Spotify de novo.');
      }
      if (res.status === 403) throw new Error(`O Spotify não deixou (${msg || 'sem permissão'}). Se o app do Spotify for novo, confira se o seu e-mail está em "User Management" no site de desenvolvedor.`);
      throw new Error(msg || `Spotify respondeu ${res.status}`);
    }
    return data;
  }

  async loadAccount() {
    try {
      const me = await this.api('GET', '/me');
      // Desde fev/2026 o Spotify não informa mais o plano (product) pra todo app: null = não sei.
      // Aí deixa pedir; se faltar Premium, o próprio Spotify recusa (PREMIUM_REQUIRED).
      this.account = { name: me.display_name || me.id, premium: me.product ? me.product === 'premium' : null };
    } catch (err) {
      this.account = null;
      this.lastError = err.message;
    }
    this.emitState();
  }

  // ---------- o que está tocando ----------
  startPolling() {
    this.stopPolling();
    const tick = async () => {
      let delay = 8000;
      try {
        if (!this.account) await this.loadAccount();
        delay = (await this.poll()) ? 3000 : 8000;
        if (this.lastError) { this.lastError = ''; this.emitState(); }
      } catch (err) {
        if (!this.connected) return;
        if (err.message !== this.lastError) { this.lastError = err.message; this.emitState(); }
        delay = 15000;
      }
      if (this.connected) this.pollTimer = setTimeout(tick, delay);
    };
    this.pollTimer = setTimeout(tick, 200);
  }

  stopPolling() { clearTimeout(this.pollTimer); this.pollTimer = null; }

  // Pergunta ao Spotify o que está tocando. Devolve true se está tocando (pra checar mais vezes).
  async poll() {
    const data = await this.api('GET', '/me/player/currently-playing', { query: { additional_types: 'track' } });
    const track = data?.item && data.currently_playing_type === 'track' ? trackOf(data.item) : null;
    const prev = this.now;
    if (!track) {
      if (prev) { this.now = null; this.emitState(); }
      return false;
    }
    const changed = !prev || prev.id !== track.id;
    if (changed) {
      this.votes.clear();
      this.shieldTries.clear();
      this.skipping = false;
      // Era um pedido do chat? Marca quem pediu e tira da fila de espera.
      const i = this.pending.findIndex((p) => sameTrack(p, track));
      const req = i >= 0 ? this.pending.splice(i, 1)[0] : null;
      track.requested = !!req;
      track.requestedBy = req?.user || null;
      track.level = req?.level || NORMAL;
      track.shieldUntilMs = track.level === PROTEGIDA ? this.config.superSeconds * 1000 : 0;
      if (!req && this.pending[0]?.sent) await this.checkSent();
    } else {
      for (const k of ['requested', 'requestedBy', 'level', 'shieldUntilMs']) track[k] = prev[k];
    }
    const now = { ...track, isPlaying: !!data.is_playing, progressMs: data.progress_ms || 0, at: Date.now() };
    const expected = prev ? prev.progressMs + (prev.isPlaying ? now.at - prev.at : 0) : 0;
    const jump = Math.abs(expected - now.progressMs) > 2500;
    this.now = now;
    if (changed || jump || prev.isPlaying !== now.isPlaying) this.emitState();
    await this.advance().catch((err) => {
      this.retryAt = Date.now() + 15_000;
      this.log({ ok: false, user: this.pending[0]?.user || null, track: this.pending[0], reason: err.message });
    });
    return now.isPlaying;
  }

  // ---------- fila ----------
  // Ordem: a que já foi pro Spotify, protegidas, fura-filas e o resto. Dentro de cada grupo, quem chegou antes.
  sort() {
    this.pending.sort((a, b) => (b.sent - a.sent) || (b.level - a.level) || (a.order - b.order));
  }

  // Manda o primeiro da fila pro Spotify (uma vez só).
  async sendHead() {
    if (this.sending) return this.sending;
    const head = this.pending[0];
    if (!head || head.sent) return null;
    head.sent = true; // já trava a posição: presente que chegar agora entra depois dele
    this.sending = this.api('POST', '/me/player/queue', { query: { uri: head.uri } })
      .catch((err) => { head.sent = false; this.sort(); throw err; })
      .finally(() => { this.sending = null; });
    await this.sending;
    this.emitState();
    return head;
  }

  // A música que mandamos não veio: se sumiu da fila do Spotify, manda de novo depois.
  async checkSent() {
    const head = this.pending[0];
    try {
      const data = await this.api('GET', '/me/player/queue');
      if (!(data?.queue || []).some((t) => t && sameTrack(head, trackOf(t)))) { head.sent = false; this.sort(); }
    } catch { /* tenta na próxima troca de música */ }
  }

  // Decide se está na hora de tocar o próximo pedido.
  async advance(force = false) {
    const now = this.now;
    if (!this.pending.length || !now?.isPlaying || (!force && Date.now() < this.retryAt)) return;
    // "Na hora": corta a música da playlist. Pedido nunca corta outro pedido.
    if (this.config.playMode === 'agora' && !now.requested && !this.pending[0].sent) {
      if (!(await this.sendHead())) return;
      await new Promise((r) => setTimeout(r, 400));
      await this.api('POST', '/me/player/next');
      setTimeout(() => this.poll().catch(() => {}), 800).unref();
    } else if (now.durationMs - this.progress() < LEAD_MS) await this.sendHead();
  }

  // ---------- presentes ----------
  wallet(user) { return this.wallets[keyOf(user)] || { credits: 0, supers: 0 }; }

  isOf(item, user) { return !!item.user && keyOf(item.user) === keyOf(user); }

  boost(item, level) {
    if (item.level >= level) return;
    item.level = level;
    item.order = ++this.seq;
    this.sort();
  }

  // Protege a música que já está tocando, contando do ponto em que ela está.
  shieldNow() {
    this.now.level = PROTEGIDA;
    this.now.shieldUntilMs = Math.max(this.now.shieldUntilMs || 0, this.progress() + this.config.superSeconds * 1000);
    this.votes.clear();
    this.shieldTries.clear();
  }

  gift(ev) {
    const c = this.config;
    const user = ev.user;
    if (ev.streaking || !keyOf(user) || !c.enabled || list(c.ignoredUsers).includes(plain(user.username))) return null;
    const is = (g) => (g.giftId ? g.giftId === String(ev.giftId) : plain(g.giftName) === plain(ev.giftName));
    const special = this.superOn && is(c.superGift);
    if (!special && !(this.prioOn && is(c.prioGift))) return null;
    const w = { ...this.wallet(user) };
    w[special ? 'supers' : 'credits'] += Math.max(1, ev.repeatCount || 1); // combo de 3 = 3
    this.wallets[keyOf(user)] = w;

    const notice = (kind, track) => {
      this.emit('boost', { kind, user, giftName: ev.giftName, giftImage: ev.giftImage || '', track: track && { name: track.name, artists: track.artists }, seconds: c.superSeconds });
      this.log({ ok: true, boost: kind, user, track: track || null });
    };
    const before = w.supers + w.credits;
    // Especial: na música da pessoa mais perto de tocar; sem nenhuma na fila, na dela que está tocando.
    while (special && w.supers > 0) {
      const item = this.pending.find((p) => this.isOf(p, user) && p.level < PROTEGIDA);
      if (item) this.boost(item, PROTEGIDA);
      else if (this.now?.requestedBy && keyOf(this.now.requestedBy) === keyOf(user) && !this.shieldLeft()) this.shieldNow();
      else break;
      w.supers -= 1;
      notice('protegida', item || this.now);
    }
    while (!special && w.credits > 0) {
      const item = this.pending.find((p) => this.isOf(p, user) && p.level === NORMAL && !p.sent);
      if (!item) break;
      this.boost(item, PRIORIDADE);
      w.credits -= 1;
      notice('prioridade', item);
    }
    if (before === w.supers + w.credits) notice(special ? 'guardou-protegida' : 'guardou', null);
    this.emitState();
    return true;
  }

  // Botões do painel em cada pedido da fila.
  edit(uid, action) {
    const item = this.pending.find((p) => p.uid === uid);
    if (!item) throw new Error('Esse pedido não está mais na fila.');
    if (action === 'remover') {
      if (item.sent) throw new Error('Essa já foi pro Spotify e vai tocar em seguida.');
      this.pending = this.pending.filter((p) => p !== item);
    } else this.boost(item, action === 'proteger' ? PROTEGIDA : PRIORIDADE);
    this.emitState();
  }

  // ---------- controles do painel ----------
  async control(action) {
    const routes = {
      tocar: ['PUT', '/me/player/play'],
      pausar: ['PUT', '/me/player/pause'],
      proxima: ['POST', '/me/player/next'],
      anterior: ['POST', '/me/player/previous'],
    };
    const r = routes[action];
    if (!r) throw new Error('Ação desconhecida.');
    // Com pedido esperando, a próxima tem que ser ele, não a da playlist.
    if (action === 'proxima' && this.pending.length) await this.sendHead();
    await this.api(r[0], r[1]);
    setTimeout(() => this.poll().catch(() => {}), 600).unref();
  }

  // A que já foi pro Spotify continua: ela vai tocar de qualquer jeito.
  clearRequests() { this.pending = this.pending.filter((p) => p.sent); this.emitState(); }

  // ---------- chat ----------
  allowed(user, who, coinsOf) {
    if (who.includes('todos')) return true;
    const r = user?.roles || {};
    return who.some((w) => (w === 'presente' ? coinsOf(user) >= this.config.minCoins : !!r[w]));
  }

  whoText(who) { return who.includes('todos') ? 'todos' : who.map((w) => WHO_LABEL[w]).join(' ou '); }

  log(entry) {
    const r = { at: Date.now(), ...entry };
    this.history.push(r);
    if (this.history.length > 40) this.history.shift();
    this.emit('log', r);
    return r;
  }

  handle(ev, coinsOf) {
    // Vale mesmo se o login do Spotify caiu: a pessoa já pagou, o fura-fila fica guardado.
    if (ev.type === 'gift') return this.config.clientId ? this.gift(ev) : null;
    if (!this.connected) return null;
    if (ev.type !== 'chat') return null;
    const c = this.config;
    const query = c.enabled ? matchCommand(ev.comment, c.command) : null;
    if (query !== null) {
      if (!query) return null;
      this.chain = this.chain.then(() => this.request(query, ev, coinsOf)).catch(() => {});
      return true;
    }
    if (c.skipEnabled && matchCommand(ev.comment, c.skipCommand) !== null) return this.voteSkip(ev, coinsOf);
    return null;
  }

  // Pedido de música (do chat ou do botão de teste do painel, que não tem user).
  async request(query, ev = null, coinsOf = () => 0) {
    const c = this.config;
    const user = ev?.user || null;
    const fail = (reason, track = null) => this.log({ ok: false, user, query, track, reason });
    if (user && list(c.ignoredUsers).includes(plain(user.username))) return fail('usuário ignorado');
    if (this.account?.premium === false) return fail('precisa de Spotify Premium');
    // Quem tem fura-fila guardado não passa por espera, limite nem "quem pode pedir".
    const paid = () => (!user ? NORMAL : this.superOn && this.wallet(user).supers > 0 ? PROTEGIDA : this.prioOn && this.wallet(user).credits > 0 ? PRIORIDADE : NORMAL);
    if (user && !paid()) {
      const who = plain(user.username);
      if (!this.allowed(user, c.who, coinsOf)) return fail(`só ${this.whoText(c.who)} podem pedir`);
      const key = user.id || who;
      const last = this.lastByUser.get(key) || 0;
      if (c.cooldown && !ev.simulated && Date.now() - last < c.cooldown * 1000) {
        return fail(`espere ${Math.ceil((c.cooldown * 1000 - (Date.now() - last)) / 1000)} s pra pedir de novo`);
      }
      if (this.pending.filter((p) => p.user && (p.user.id || p.user.username) === (user.id || user.username)).length >= c.maxPerUser) {
        return fail(`já tem ${c.maxPerUser} pedido(s) na fila`);
      }
    }
    if (!paid() && this.pending.length >= c.maxQueue) return fail('fila de pedidos cheia');

    let track;
    try {
      const link = query.match(/(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/);
      if (link) track = trackOf(await this.api('GET', `/tracks/${link[1]}`));
      else {
        const found = await this.api('GET', '/search', { query: { q: query.slice(0, 100), type: 'track', limit: '5' } });
        const items = (found?.tracks?.items || []).map(trackOf);
        // Prefere a primeira que passa nos filtros.
        track = items.find((t) => !this.blockReason(t)) || items[0];
      }
    } catch (err) { return fail(err.message); }
    if (!track) return fail('não achei essa música');
    const why = this.blockReason(track);
    if (why) return fail(why, track);
    if (this.now && sameTrack(this.now, track)) return fail('já está tocando', track);
    if (this.pending.some((p) => sameTrack(p, track))) return fail('já está na fila', track);

    const level = paid();
    const pay = (n) => {
      if (!level) return;
      const w = { ...this.wallet(user) };
      w[level === PROTEGIDA ? 'supers' : 'credits'] += n;
      this.wallets[keyOf(user)] = w;
    };
    const req = { ...track, uid: randomBytes(6).toString('hex'), user, at: Date.now(), level, order: ++this.seq, sent: false };
    pay(-1);
    this.pending.push(req);
    this.sort();
    try { await this.advance(true); } catch (err) {
      // Só recusa se foi este pedido que o Spotify não aceitou; os outros continuam esperando.
      if (this.pending[0] === req && !req.sent) {
        this.pending.shift();
        pay(1);
        this.emitState();
        return fail(err.message, track);
      }
    }

    if (user) {
      this.lastByUser.set(user.id || plain(user.username), Date.now());
      if (this.lastByUser.size > 2000) this.lastByUser.clear();
    }
    this.emit('request', req);
    this.emitState();
    return this.log({ ok: true, user, query, track });
  }

  blockReason(t) {
    const c = this.config;
    if (c.blockExplicit && t.explicit) return 'música explícita (bloqueada)';
    if (t.durationMs > c.maxMinutes * 60_000) return `mais longa que ${c.maxMinutes} min`;
    const blocked = list(c.blockedWords);
    if (blocked.length) {
      const hay = plain(`${t.name} ${t.artists}`);
      if (blocked.some((w) => hay.includes(w))) return 'artista ou palavra bloqueada';
    }
    return '';
  }

  voteSkip(ev, coinsOf) {
    const c = this.config;
    const user = ev.user;
    const fail = (reason) => this.log({ ok: false, skip: true, user, reason });
    if (!this.now) return fail('nada tocando');
    if (list(c.ignoredUsers).includes(plain(user?.username))) return fail('usuário ignorado');
    if (this.skipping) return null;
    const mod = c.modsSkip && user?.roles?.moderador;
    const left = this.shieldLeft();
    if (left > 0) {
      const secs = Math.ceil(left / 1000);
      if (!this.shieldTries.has(keyOf(user))) {
        this.shieldTries.add(keyOf(user));
        this.emit('vote', { user, blocked: true, seconds: secs });
      }
      return fail(`música protegida por mais ${secs} s`);
    }
    if (!mod && !this.allowed(user, c.skipWho, coinsOf)) return fail(`só ${this.whoText(c.skipWho)} podem pular`);
    if (!mod && c.onlyRequestedSkip && !this.now.requestedBy) return fail('só dá pra pular música pedida pelo chat');
    const voter = user?.id || user?.username || ev.id;
    if (!mod && this.votes.has(voter)) return fail('já votou nesta música');
    this.votes.set(voter, user);
    const count = this.votes.size;
    const needed = this.votesNeeded();
    const done = mod || count >= needed;
    this.emit('vote', { user, count, needed, byMod: !!mod, done });
    if (done) {
      this.skipping = true; // votos que chegarem até a música trocar não contam pra próxima
      setTimeout(() => { this.skipping = false; }, 6000).unref();
      this.skipJob = this.control('proxima').catch((err) => { this.skipping = false; this.votes.clear(); this.lastError = err.message; this.emitState(); });
      this.emitState();
      return this.log({ ok: true, skip: true, user, reason: mod ? 'moderador pulou' : `pulou com ${count} voto(s)` });
    }
    this.emitState();
    return this.log({ ok: true, skip: true, user, reason: `voto ${count}/${needed}` });
  }
}
