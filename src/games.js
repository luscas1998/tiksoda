import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { JsonStore } from './store.js';
import { plain } from './commands.js';
import { photoArt, SIZES } from './photo.js';

// Aba Jogos: "quando acontecer X na live, fazer Y no Minecraft".
// O mod do TikSoda se conecta aqui (ws /jogo) e recebe uma ação de cada vez.
//
// Gatilhos: { type: 'gift', giftId, giftName, each }   presente específico (each: multiplica pelo combo)
//           { type: 'any', each }                      todo presente, junto com a ação própria dele
//           { type: 'coins', min, each }               qualquer presente a partir de N moedas
//           { type: 'likes', amount }                  a cada N likes na live
//           { type: 'follow' } · { type: 'share' }
//           { type: 'chat', word }                     comentário igual à palavra ou começando com ela
// Ações:    mob/item { id, name } · efeito { id, name, seconds, level } · tnt · raio · fogos · cura
//           caixa { value, count }                     jogo da caixa (ver BOX)
//           foto                                       foto de perfil em pixel art, no local marcado no jogo
//           tempo { value } · comando { command }      ({nome} vira o @ de quem mandou)
export const ACTIONS = ['mob', 'item', 'efeito', 'tnt', 'raio', 'fogos', 'cura', 'tempo', 'comando', 'caixa', 'foto'];
// Dois modos do Minecraft, um ativo por vez. O modo de cada ação sai do tipo dela.
export const MODES = { tnt: 'Minecraft TNT', interativo: 'Minecraft Interativo' };
const modeOf = (rule) => (rule.action.type === 'caixa' ? 'tnt' : 'interativo');
export const MOD_VERSION = '1.4.0'; // versão do mod que acompanha o app
// O jogo da caixa.
const BOX = {
  tnt: { label: 'TNT na caixa', max: 100 }, tntforte: { label: 'TNT forte', max: 20 }, tntfraca: { label: 'TNT fraca', max: 100 }, tntfalsa: { label: 'TNT falsa', max: 100 },
  raio: { label: 'Raio na caixa', max: 5 }, enderman: { label: 'Enderman ladrão', max: 10 }, prisao: { label: 'Prisão', max: 60, seconds: true },
  bloco: { label: 'Bloco de ajuda', max: 100 }, camada: { label: 'Camada de ajuda', max: 10 }, encher: { label: 'Enche a caixa', max: 1 }, esvaziar: { label: 'Esvazia a caixa', max: 1 },
};
const TIMES = { dia: 'Amanhecer', noite: 'Anoitecer', sol: 'Tempo limpo', chuva: 'Chuva', tempestade: 'Tempestade' };
// Limite por envio; os que têm quantidade se multiplicam no combo.
const MAX_COUNT = { mob: 20, item: 64, tnt: 20, raio: 10, fogos: 15 };
const maxOf = (a) => (a.type === 'caixa' ? BOX[a.value].max : MAX_COUNT[a.type] || 0); // 0: não tem quantidade
const QUEUE_MAX = 100;
const USER_WAIT = 30_000; // tempo entre dois comandos de chat da mesma pessoa
const ANSWER_MS = 10_000;
const LOG_MAX = 40;
// O que aparece no chat do Minecraft. Comentário tem limite de ritmo; presente, follow e inscrição passam sempre.
const SAY = ['chat', 'follow', 'sub', 'gift'];
const SAY_PER_SECOND = 4;
const SAY_BURST = 8;

// Ritmo e aviso são de cada modo; os do TNT levam o prefixo "tnt".
const DEFAULTS = { interval: 1.5, maxMobs: 25, life: 5, protect: true, show: 'chat', photoSeconds: 10 };
const int = (v, min, max, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
// O @ entra em comandos do jogo: só passa o que um @ do TikTok pode ter.
const safeName = (user) => String(user?.username || '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 24) || 'alguem';

export class Games extends EventEmitter {
  constructor(dataDir) {
    super();
    this.store = new JsonStore(dataDir, 'jogos.json', { rules: [], config: {} });
    this.lists = new JsonStore(dataDir, 'jogos-lista.json', { mobs: [], items: [], effects: [] }); // o que existe no jogo, com os mods
    this.reload();
    this.mode = 'ligado'; // ligado · pausado (guarda na fila) · parado (ignora)
    this.queue = [];
    this.log = [];
    this.socket = null;
    this.game = null;
    this.lastSeen = 0;
    this.busy = null;
    this.nextAt = 0;
    this.chatAt = new Map();
    this.photoUntil = 0;
    this.sayLeft = SAY_BURST;
    this.sayAt = 0;
  }

  // ---------- regras ----------
  // Só entra o que passa na validação, também vindo de backup.
  reload() {
    const d = this.store.load();
    const rules = [];
    for (const r of Array.isArray(d.rules) ? d.rules : []) {
      try { rules.push({ id: String(r.id || randomUUID()), ...this.validate(r) }); } catch { /* regra estragada */ }
    }
    // Quem vem da versão sem modos: se já usa a caixa, começa nela.
    const active = d.config?.active ?? (rules.some((r) => r.enabled && modeOf(r) === 'tnt') ? 'tnt' : 'interativo');
    this.config = this.cleanConfig({ ...d.config, active });
    this.store.data = { rules, config: this.config };
  }

  list() { return this.store.data.rules; }
  cleanConfig(c = {}) {
    const v = { ...DEFAULTS, ...c };
    const pace = (x) => (Number.isFinite(Number(x)) ? Math.min(30, Math.max(0.2, Number(x))) : DEFAULTS.interval);
    const show = (x) => (['chat', 'titulo', 'nada'].includes(x) ? x : 'chat');
    return {
      active: Object.hasOwn(MODES, v.active) ? v.active : '', // vazio: nenhum modo ligado
      interval: pace(v.interval), tntInterval: pace(v.tntInterval ?? v.interval),
      maxMobs: int(v.maxMobs, 1, 100, DEFAULTS.maxMobs),
      life: int(v.life, 0, 60, DEFAULTS.life),
      photoSeconds: int(v.photoSeconds, 0, 600, DEFAULTS.photoSeconds),
      say: Object.fromEntries(SAY.map((k) => [k, v.say?.[k] !== false])),
      protect: v.protect !== false,
      show: show(v.show), tntShow: show(v.tntShow ?? v.show),
    };
  }

  configure(patch) {
    const before = this.config.active;
    this.config = this.store.data.config = this.cleanConfig({ ...this.config, ...patch });
    this.store.save();
    this.sendConfig();
    if (this.config.active !== before) { this.queue = []; this.send({ t: 'clear' }); } // o outro modo sai de cena
    this.changed();
    return this.config;
  }

  validate(input) {
    const t = input?.trigger || {};
    const a = input?.action || {};
    let trigger;
    switch (t.type) {
      case 'gift':
        trigger = { type: 'gift', giftId: text(t.giftId, 40), giftName: text(t.giftName, 80), each: t.each !== false };
        if (!trigger.giftId && !trigger.giftName) throw new Error('Escolha o presente.');
        break;
      case 'any': trigger = { type: 'any', each: t.each !== false }; break;
      case 'coins': trigger = { type: 'coins', min: int(t.min, 1, 1e6, 1), each: t.each !== false }; break;
      case 'likes': trigger = { type: 'likes', amount: int(t.amount, 1, 1e7, 100) }; break;
      case 'follow': case 'share': trigger = { type: t.type }; break;
      case 'chat':
        trigger = { type: 'chat', word: text(t.word, 40).toLowerCase() };
        if (!trigger.word) throw new Error('Escreva a palavra do chat.');
        break;
      default: throw new Error('Escolha quando a ação acontece.');
    }
    if (!ACTIONS.includes(a.type)) throw new Error('Escolha o que acontece no jogo.');
    const action = { type: a.type };
    if (['mob', 'item', 'efeito'].includes(a.type)) {
      action.id = text(a.id, 120).toLowerCase();
      if (action.id && !action.id.includes(':')) action.id = `minecraft:${action.id}`;
      if (!ID.test(action.id)) throw new Error({ mob: 'Escolha o monstro ou animal.', item: 'Escolha o item.', efeito: 'Escolha o efeito.' }[a.type]);
      action.name = text(a.name, 80) || action.id.split(':')[1].replaceAll('_', ' ');
    }
    if (a.type === 'caixa') { if (!Object.hasOwn(BOX, a.value)) throw new Error('Escolha o que acontece na caixa.'); action.value = a.value; }
    if (maxOf(action)) action.count = int(a.count, 1, maxOf(action), 1);
    if (a.type === 'efeito') { action.seconds = int(a.seconds, 1, 600, 15); action.level = int(a.level, 1, 10, 1); }
    if (a.type === 'tempo') { if (!TIMES[a.value]) throw new Error('Escolha o tempo.'); action.value = a.value; }
    if (a.type === 'comando') {
      action.command = text(a.command, 250).replace(/^\/+/, '').replace(/[\r\n]+/g, ' ');
      if (!action.command) throw new Error('Escreva o comando.');
    }
    return { name: text(input.name, 60), enabled: input.enabled !== false, trigger, action };
  }

  create(input) {
    const rule = { id: randomUUID(), ...this.validate(input) };
    this.list().push(rule);
    this.store.save(); this.changed();
    return rule;
  }

  find(id) {
    const rule = this.list().find((r) => r.id === id);
    if (!rule) throw new Error('Ação não encontrada.');
    return rule;
  }

  update(id, input) {
    const rule = this.find(id);
    const next = { id, ...this.validate({ ...rule, ...input }) };
    this.list()[this.list().indexOf(rule)] = next;
    this.store.save(); this.changed();
    return next;
  }

  remove(id) {
    this.store.data.rules = this.list().filter((r) => r.id !== id);
    this.queue = this.queue.filter((q) => q.ruleId !== id);
    this.store.save(); this.changed();
  }

  // ---------- eventos da live ----------
  handle(ev, likesBefore = 0, likesAfter = 0) {
    if (this.mode === 'parado') return;
    const on = this.list().filter((r) => r.enabled && modeOf(r) === this.config.active);
    if (!on.length) return;
    if (ev.type === 'gift') {
      if (ev.streaking) return; // espera o combo acabar
      let hits = on.filter((r) => r.trigger.type === 'gift' && (r.trigger.giftId ? r.trigger.giftId === String(ev.giftId)
        : r.trigger.giftName.toLowerCase() === String(ev.giftName).toLowerCase()));
      if (!hits.length) {
        // Sem ação própria: vale a faixa de moedas mais alta que ele alcança.
        const by = (r) => (r.trigger.each ? ev.coinsEach : ev.totalCoins);
        const ranges = on.filter((r) => r.trigger.type === 'coins' && by(r) >= r.trigger.min);
        const top = Math.max(...ranges.map((r) => r.trigger.min));
        hits = ranges.filter((r) => r.trigger.min === top);
      }
      hits = [...hits, ...on.filter((r) => r.trigger.type === 'any')];
      const reason = `${ev.repeatCount > 1 ? `${ev.repeatCount}x ` : ''}${ev.giftName}`;
      for (const r of hits) this.push(r, ev.user, reason, r.trigger.each ? ev.repeatCount : 1);
    } else if (ev.type === 'like') {
      for (const r of on) {
        if (r.trigger.type !== 'likes') continue;
        const n = Math.floor(likesAfter / r.trigger.amount) - Math.floor(likesBefore / r.trigger.amount);
        if (n > 0) this.push(r, ev.user, `${r.trigger.amount} likes`, Math.min(n, 3));
      }
    } else if (ev.type === 'follow' || ev.type === 'share') {
      for (const r of on) if (r.trigger.type === ev.type) this.push(r, ev.user, ev.type === 'follow' ? 'seguiu' : 'compartilhou');
    } else if (ev.type === 'chat') {
      const said = plain(ev.comment).trim();
      const word = (r) => plain(r.trigger.word);
      const hits = on.filter((r) => r.trigger.type === 'chat' && (said === word(r) || said.startsWith(`${word(r)} `)));
      if (!hits.length) return;
      const who = ev.user?.id || ev.user?.username;
      if (Date.now() - (this.chatAt.get(who) || 0) < USER_WAIT) return;
      if (this.chatAt.size > 2000) this.chatAt.clear();
      this.chatAt.set(who, Date.now());
      for (const r of hits) this.push(r, ev.user, r.trigger.word);
    }
  }

  test(id, user) {
    if (!this.socket) throw new Error('O Minecraft não está conectado. Abra o jogo com o mod do TikSoda e entre num mundo.');
    if (this.mode === 'parado') throw new Error('As ações estão paradas. Clique em Continuar.');
    const rule = this.find(id);
    if (modeOf(rule) !== this.config.active) throw new Error(`Ative o ${MODES[modeOf(rule)]} primeiro.`);
    this.push(rule, user, 'teste');
  }

  push(rule, user, reason, times = 1) {
    // Jogo fechado: não guarda, pra não despejar tudo de uma vez quando ele abrir.
    // Se caiu agora há pouco, guarda: pode ser só o jogo reabrindo.
    if (!this.socket && Date.now() - this.lastSeen > 5 * 60_000) return;
    const a = rule.action;
    const count = maxOf(a) ? Math.min(maxOf(a), a.count * Math.max(1, times)) : 1;
    if (a.type === 'foto') { // a mesma pessoa de novo: a foto dela já está na fila
      const same = this.queue.find((q) => q.ruleId === rule.id && user?.username && q.user.username === user.username);
      if (same) { same.reason = reason; this.changed(); return; }
    }
    const paid = ['gift', 'any', 'coins'].includes(rule.trigger.type);
    if (this.queue.length >= QUEUE_MAX) {
      // Fila cheia: presente tira do fim da fila algo que não foi pago.
      const i = paid ? this.queue.findLastIndex((q) => !q.paid) : -1;
      if (i < 0) { this.note(false, user, reason, 'Fila cheia', modeOf(rule)); return; }
      this.queue.splice(i, 1);
    }
    this.queue.push({ uid: randomUUID(), ruleId: rule.id, mode: modeOf(rule), user: { nickname: user?.nickname || '', username: user?.username || '' }, avatar: user?.avatar || '', reason, action: a, count, paid, label: labelOf(rule, count) });
    this.changed();
    this.pump();
  }

  // ---------- fila ----------
  runnable(q) {
    if (q.action.type === 'foto') return Date.now() >= this.photoUntil; // cada foto fica um tempo mínimo
    if (q.action.type !== 'mob') return true;
    return (this.game?.mobs || 0) < this.config.maxMobs; // cheio de monstros: espera, e o resto passa na frente
  }

  async pump() {
    clearTimeout(this.timer);
    if (!this.queue.length || this.busy || this.mode !== 'ligado' || !this.socket || !this.game?.ready) return;
    const wait = this.nextAt - Date.now();
    if (wait > 0) { this.timer = setTimeout(() => this.pump(), wait); return; }
    const i = this.queue.findIndex((q) => this.runnable(q));
    if (i < 0) return; // o próximo aviso do jogo chama de novo
    const [q] = this.queue.splice(i, 1);
    this.busy = q;
    let art;
    if (q.action.type === 'foto') {
      this.changed();
      const size = this.game.photo?.size;
      art = await photoArt({ ...q.user, avatar: q.avatar }, SIZES.includes(size) ? size : 48);
      if (this.busy !== q) return; // a conexão caiu enquanto a foto baixava
    }
    this.send({
      t: 'do', id: q.uid, action: q.action, ...(art ? { art } : {}), count: q.count, who: q.user.nickname || q.user.username, reason: q.reason, label: q.label,
      maxMobs: this.config.maxMobs, life: this.config.life * 60, show: q.mode === 'tnt' ? this.config.tntShow : this.config.show,
      ...(q.action.type === 'comando' ? { command: q.action.command.replaceAll('{nome}', safeName(q.user)) } : {}),
    });
    this.answerTimer = setTimeout(() => this.finish({ id: q.uid, ok: false, msg: 'O jogo não respondeu.' }), ANSWER_MS);
    this.changed();
  }

  finish({ id, ok, retry, msg }) {
    const q = this.busy;
    if (!q || q.uid !== id) return;
    clearTimeout(this.answerTimer);
    this.busy = null;
    if (retry) {
      if (this.game) this.game.ready = false; // espera o próximo aviso do jogo
      if (this.mode !== 'parado' && q.mode === this.config.active) this.queue.unshift(q);
    } else {
      this.nextAt = Date.now() + (q.mode === 'tnt' ? this.config.tntInterval : this.config.interval) * 1000;
      this.note(!!ok, q.user, q.reason, ok ? q.label : text(msg, 200) || 'Não funcionou.', q.mode);
      if (ok && q.action.type === 'foto') this.photoUntil = Date.now() + this.config.photoSeconds * 1000;
      if (ok) this.emit('done', { ruleId: q.ruleId, user: q.user, label: q.label });
    }
    this.changed();
    this.pump();
  }

  note(ok, user, reason, what, mode) {
    this.log.unshift({ at: Date.now(), mode, ok, user: { nickname: user?.nickname || '', username: user?.username || '' }, reason, what });
    this.log.length = Math.min(this.log.length, LOG_MAX);
    this.changed();
  }

  setMode(mode) {
    if (!['ligado', 'pausado', 'parado'].includes(mode)) throw new Error('Modo desconhecido.');
    this.mode = mode;
    if (mode === 'parado') { this.queue = []; this.send({ t: 'clear' }); }
    this.changed();
    this.pump();
  }

  clearMobs() {
    if (!this.socket) throw new Error('O Minecraft não está conectado.');
    this.send({ t: 'clear' });
  }

  erasePhoto() {
    if (!this.socket) throw new Error('O Minecraft não está conectado.');
    this.photoUntil = 0;
    this.send({ t: 'erase' });
  }

  // ---------- chat do TikTok dentro do jogo ----------
  say(ev) {
    if (!this.socket || !this.config.say[ev.type] || ev.streaking) return;
    if (ev.type === 'chat') {
      const now = Date.now();
      this.sayLeft = Math.min(SAY_BURST, this.sayLeft + (now - this.sayAt) / 1000 * SAY_PER_SECOND);
      this.sayAt = now;
      if (this.sayLeft < 1) return;
      this.sayLeft--;
    }
    const n = ev.type === 'gift' ? ev.repeatCount : ev.type === 'sub' ? ev.months : 0;
    this.send({ t: 'say', kind: ev.type, who: text(ev.user?.nickname || ev.user?.username || 'Alguém', 40), text: text(ev.type === 'gift' ? ev.giftName : ev.comment, 200), n: n || 0 });
  }

  clearQueue() { this.queue = []; this.changed(); }

  // ---------- conexão com o mod ----------
  attach(socket) {
    if (this.socket) this.socket.close(1000, 'outro jogo'); // vale o último que abriu
    this.socket = socket;
    this.game = null;
    socket.on('message', (raw) => {
      if (this.socket !== socket) return;
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      this.receive(m);
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null; this.game = null; this.lastSeen = Date.now();
      clearTimeout(this.answerTimer);
      if (this.busy?.mode === this.config.active) this.queue.unshift(this.busy);
      this.busy = null;
      this.changed();
    });
    this.sendConfig();
    this.changed();
  }

  sendConfig() { this.send({ t: 'config', protect: this.config.protect, mode: this.config.active }); }

  receive(m) {
    if (m?.t === 'hello') {
      if (this.modVersion !== text(m.mod, 20)) { this.modVersion = text(m.mod, 20); this.changed(); }
      const clean = (l) => (Array.isArray(l) ? l : []).filter((x) => Array.isArray(x) && ID.test(x[0])).slice(0, 20000).map(([id, name]) => [id, text(name, 80)]);
      const next = { mc: text(m.mc, 20), mod: text(m.mod, 20), mobs: clean(m.mobs), items: clean(m.items), effects: clean(m.effects) };
      if (JSON.stringify(next) !== JSON.stringify(this.lists.data)) {
        this.lists.data = next;
        this.lists.save();
        this.emit('lists');
      }
    } else if (m?.t === 'state') {
      const game = { world: !!m.world, ready: !!m.ready, why: text(m.why, 20), player: text(m.player, 40), mobs: int(m.mobs, 0, 1e6, 0), peaceful: !!m.peaceful, box: !!m.box, filled: int(m.filled, 0, 1e6, 0), total: int(m.total, 0, 1e6, 0), wins: int(m.wins, 0, 1e6, 0), photo: { place: !!m.photo?.place, on: !!m.photo?.on, size: int(m.photo?.size, 0, 256, 0) } };
      const same = JSON.stringify(game) === JSON.stringify(this.game);
      this.game = game;
      if (!same) this.changed();
      this.pump();
    } else if (m?.t === 'done') this.finish(m);
  }

  send(msg) { if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(msg)); }

  // ---------- estado pro painel e overlay ----------
  changed() { this.emit('state', this.publicState()); }
  publicState() {
    return {
      connected: !!this.socket, oldMod: !!this.socket && !!this.modVersion && this.modVersion !== MOD_VERSION, game: this.game, mode: this.mode, config: this.config,
      queue: this.queue.slice(0, 20).map(({ uid, user, reason, label }) => ({ uid, user, reason, label })), queued: this.queue.length,
      log: this.log,
      rules: this.list().map((r) => ({ ...r, mode: modeOf(r), label: labelOf(r) })),
    };
  }
}

export function labelOf(rule, count = rule.action.count) {
  const a = rule.action;
  if (rule.name) return rule.name;
  const x = count > 1 ? `${count}x ` : '';
  switch (a.type) {
    case 'mob': case 'item': return x + a.name;
    case 'efeito': return `${a.name} por ${a.seconds}s`;
    case 'tnt': return `${x}TNT`;
    case 'raio': return `${x}Raio`;
    case 'fogos': return `${x}Fogos`;
    case 'caixa': return BOX[a.value].seconds ? `${BOX[a.value].label} por ${count}s` : x + BOX[a.value].label;
    case 'foto': return 'Foto em pixel art';
    case 'cura': return 'Cura completa';
    case 'tempo': return TIMES[a.value];
    default: return 'Surpresa';
  }
}
