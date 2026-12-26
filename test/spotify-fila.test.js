import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Spotify } from '../src/spotify.js';

const track = (id, ms = 200_000) => ({ id, uri: `spotify:track:${id}`, name: `Musica ${id}`, artists: [{ name: 'Banda' }], album: { images: [] }, duration_ms: ms });
const pessoa = (n, roles = {}) => ({ id: n, username: n, nickname: n, roles });
const chat = (n, comment, roles) => ({ id: `${n}-${Math.random()}`, type: 'chat', user: pessoa(n, roles), comment });
const gift = (n, coins, extra = {}) => ({ id: `${n}-g`, type: 'gift', user: pessoa(n), giftId: '1', giftName: 'Rosa', totalCoins: coins, repeatCount: 1, streaking: false, ...extra });
const FURA = { giftId: '1', giftName: 'Rosa' };
const ESPECIAL = { giftId: '99', giftName: 'Coroa' };

// Spotify de mentira: uma música tocando, a fila dele e o "próxima".
function montar(cfg = {}, dir = mkdtempSync(path.join(os.tmpdir(), 'tiksoda-'))) {
  writeFileSync(path.join(dir, 'spotify.json'), JSON.stringify({ clientId: 'abc', cooldown: 0, playMode: 'fila', prioGift: FURA, superGift: ESPECIAL, ...cfg }));
  writeFileSync(path.join(dir, 'spotify-login.json'), JSON.stringify({ refreshToken: 'x' }));
  const s = new Spotify(dir, 1);
  s.stopPolling();
  const sp = { now: track('playlist'), progress: 10_000, playing: true, queue: [], sent: [], falha: '' };
  s.api = async (method, url, { query } = {}) => {
    if (url === '/search') return { tracks: { items: [track(query.q)] } };
    if (url === '/me/player/currently-playing') return sp.now && { item: sp.now, currently_playing_type: 'track', is_playing: sp.playing, progress_ms: sp.progress };
    if (url === '/me/player/queue' && method === 'GET') return { queue: sp.queue };
    if (url === '/me/player/queue') {
      if (sp.falha) throw new Error(sp.falha);
      const id = query.uri.split(':')[2]; sp.queue.push(track(id)); sp.sent.push(id); return null;
    }
    if (url === '/me/player/next') { sp.now = sp.queue.shift() || track('playlist2'); sp.progress = 0; return null; }
    return null;
  };
  const say = async (...a) => { s.handle(chat(...a), () => 0); await s.chain; };
  const fila = () => s.pending.map((p) => p.id);
  // A música atual chega perto do fim, a próxima é mandada e começa.
  const acabar = async () => {
    sp.progress = sp.now.duration_ms - 5_000; await s.poll();
    sp.now = sp.queue.shift() || track(`playlist${Math.random()}`); sp.progress = 0; await s.poll();
  };
  return { s, sp, say, fila, acabar, dir };
}

test('pedido espera no TikSoda e só vai pro Spotify perto do fim da música', async () => {
  const { s, sp, say, fila, acabar } = montar();
  await s.poll();
  await say('ana', '!musica A'); await say('leo', '!musica B');
  assert.deepEqual(fila(), ['A', 'B']); assert.deepEqual(sp.sent, []);
  await acabar();
  assert.deepEqual(sp.sent, ['A']); assert.equal(s.now.id, 'A'); assert.equal(s.now.requestedBy.id, 'ana'); assert.deepEqual(fila(), ['B']);
});

test('modo na hora corta a playlist mas não corta outro pedido', async () => {
  const { s, sp, say, fila } = montar({ playMode: 'agora' });
  await s.poll();
  await say('ana', '!musica A'); await s.poll();
  assert.equal(s.now.id, 'A');
  await say('leo', '!musica B'); await s.poll();
  assert.equal(s.now.id, 'A'); assert.deepEqual(fila(), ['B']); assert.deepEqual(sp.sent, ['A']);
});

test('presente escolhido fura a fila por ordem de chegada; outros presentes não', async () => {
  const { s, say, fila } = montar();
  await s.poll();
  for (const n of ['a', 'b', 'c', 'd']) await say(n, `!musica ${n.toUpperCase()}`);
  s.handle(gift('c', 5000, { giftId: '7', giftName: 'Leão' })); assert.deepEqual(fila(), ['A', 'B', 'C', 'D']);
  s.handle(gift('c', 1)); assert.deepEqual(fila(), ['C', 'A', 'B', 'D']);
  s.handle(gift('d', 1)); assert.deepEqual(fila(), ['C', 'D', 'A', 'B']);
});

test('sem presente escolhido, nada fura a fila', async () => {
  const { s, say, fila } = montar({ prioGift: null });
  await s.poll(); await say('a', '!musica A'); await say('b', '!musica B'); s.handle(gift('b', 99));
  assert.deepEqual(fila(), ['A', 'B']); assert.equal(s.publicState().offer.prioGift, null);
});

test('combo em andamento não conta duas vezes e vale pela quantidade', async () => {
  const { s } = montar();
  s.handle(gift('c', 2, { streaking: true, repeatCount: 2 })); s.handle(gift('c', 3, { repeatCount: 3 }));
  assert.equal(s.wallet(pessoa('c')).credits, 3);
});

test('fura-fila guardado vale no próximo pedido, com fila cheia e sem espera', async () => {
  const { s, say, fila } = montar({ maxQueue: 1, cooldown: 100, who: ['seguidor'] });
  await s.poll();
  await say('a', '!musica A', { seguidor: true });
  s.handle(gift('z', 10));
  await say('z', '!musica Z');
  assert.deepEqual(fila(), ['Z', 'A']); assert.equal(s.wallet(pessoa('z')).credits, 0);
});

test('pedido recusado devolve o fura-fila', async () => {
  const { s, say, fila } = montar({ blockedWords: 'ruim' });
  await s.poll();
  s.handle(gift('z', 10)); await say('z', '!musica ruim');
  assert.deepEqual(fila(), []); assert.equal(s.wallet(pessoa('z')).credits, 1);
});

test('presente especial passa na frente dos fura-filas e pega a música mais próxima', async () => {
  const { s, say, fila } = montar({ maxPerUser: 3 });
  await s.poll();
  await say('a', '!musica A'); await say('b', '!musica B1'); await say('b', '!musica B2');
  s.handle(gift('a', 10));
  s.handle(gift('b', 50, ESPECIAL));
  assert.deepEqual(fila(), ['B1', 'A', 'B2']); assert.equal(s.pending[0].level, 2);
  assert.equal(s.wallet(pessoa('b')).credits, 0, 'especial não vira fura-fila também');
});

test('música protegida ignora !pular (até de moderador) por 1:30 e depois aceita', async () => {
  const { s, sp, say, acabar } = montar({ skipVotes: 1, prioDoubleVotes: false });
  await s.poll();
  await say('a', '!musica A'); s.handle(gift('a', 50, ESPECIAL)); await acabar();
  assert.equal(s.publicState().now.shieldUntilMs, 90_000);
  await say('m', '!pular', { moderador: true }); await say('b', '!pular');
  assert.equal(sp.now.id, 'A'); assert.equal(s.votes.size, 0);
  sp.progress = 91_000; await s.poll();
  await say('b', '!pular'); await s.skipJob;
  assert.notEqual(sp.now.id, 'A');
});

test('especial sem pedido na fila protege a música da pessoa que está tocando', async () => {
  const { s, sp, say, acabar } = montar();
  await s.poll(); await say('a', '!musica A'); await acabar();
  sp.progress = 30_000; await s.poll();
  s.handle(gift('a', 50, ESPECIAL));
  assert.ok(Math.abs(s.now.shieldUntilMs - 120_000) < 1000);
});

test('votos: avisa quem votou, quantos faltam e dobra em música com prioridade', async () => {
  const { s, sp, say, acabar } = montar({ skipVotes: 2 });
  const votos = []; s.on('vote', (v) => votos.push(v));
  await s.poll(); await say('a', '!musica A'); s.handle(gift('a', 10)); await say('b', '!musica B'); await acabar();
  assert.equal(s.publicState().votes.needed, 4);
  for (const n of ['1', '2', '2', '3']) await say(n, '!pular');
  assert.deepEqual(votos.map((v) => [v.user.id, v.count, v.needed]), [['1', 1, 4], ['2', 2, 4], ['3', 3, 4]]);
  await say('4', '!pular'); await s.skipJob; await s.poll();
  assert.equal(s.now.id, 'B', 'pular leva pro próximo pedido, não pra playlist'); assert.deepEqual(sp.sent, ['A', 'B']);
});

test('erro do Spotify no modo na hora recusa o pedido e devolve o fura-fila', async () => {
  const { s, sp, say, fila } = montar({ playMode: 'agora' });
  await s.poll(); s.handle(gift('a', 10)); sp.falha = 'Nenhum Spotify tocando';
  await say('a', '!musica A');
  assert.deepEqual(fila(), []); assert.equal(s.wallet(pessoa('a')).credits, 1);
});

test('música mandada que sumiu da fila do Spotify é mandada de novo', async () => {
  const { s, sp, say, acabar } = montar();
  await s.poll(); await say('a', '!musica A');
  sp.progress = 195_000; await s.poll(); assert.deepEqual(sp.sent, ['A']);
  sp.queue = []; sp.now = track('outra'); sp.progress = 0; await s.poll();
  assert.equal(s.pending[0].sent, false);
  await acabar(); assert.equal(s.now.id, 'A');
});

test('fila e fura-filas sobrevivem ao fechar o app e zeram em live nova', async () => {
  const { s, say, dir } = montar();
  await s.poll(); await say('a', '!musica A'); s.handle(gift('z', 2, { repeatCount: 2 })); s.flush();
  const b = montar({}, dir).s;
  assert.equal(b.pending[0].id, 'A'); assert.deepEqual(b.wallet(pessoa('z')), { credits: 2, supers: 0 });
  b.resetForNewLive();
  assert.equal(b.pending.length, 0); assert.equal(b.wallet(pessoa('z')).credits, 0);
});

test('Spotify que não informa o plano não bloqueia pedidos; conta grátis informada bloqueia', async () => {
  for (const [me, premium, entrou] of [[{ id: 'eu' }, null, 1], [{ id: 'eu', product: 'premium' }, true, 1], [{ id: 'eu', product: 'free' }, false, 0]]) {
    const { s, say, fila } = montar();
    const api = s.api;
    s.api = async (m, url, o) => (url === '/me' ? me : api(m, url, o));
    await s.loadAccount(); await s.poll();
    assert.equal(s.account.premium, premium);
    await say('ana', '!musica A');
    assert.equal(fila().length, entrou);
  }
});

test('votos próprios do fura-fila e do especial; quem atualiza mantém o número que tinha', () => {
  const votos = (cfg) => { const { s } = montar(cfg); return [0, 1, 2].map((level) => { s.now = { level }; return s.votesNeeded(); }); };
  assert.deepEqual(votos({ skipVotes: 4, prioVotes: 6, superVotes: 10 }), [4, 6, 10]);
  assert.deepEqual(votos({ skipVotes: 4, prioDoubleVotes: true }), [4, 8, 8]);
  assert.deepEqual(votos({ skipVotes: 4, prioDoubleVotes: false }), [4, 4, 4]);
  const { s } = montar({ skipVotes: 4 });
  s.update({ prioVotes: 5 }); s.update({ skipVotes: 2 });
  assert.deepEqual([s.config.skipVotes, s.config.prioVotes, s.config.superVotes], [2, 5, 8]);
});

test('quem votou fica na lista até a música trocar; comandos com variações', async () => {
  const { s, sp, say, fila } = montar({ skipVotes: 3, command: '!musica, !pedir', skipCommand: '!pular, !proxima' });
  await s.poll();
  await say('ana', '!MÚSICA A'); await say('leo', '!Pedir B'); assert.deepEqual(fila(), ['A', 'B']);
  await say('ana', '!PULAR'); await say('ana', '!pular'); await say('leo', '!Próxima');
  let v = s.publicState().votes;
  assert.equal(v.count, 2); assert.equal(v.command, '!pular'); assert.deepEqual(v.users.map((u) => u.nickname), ['ana', 'leo']);
  await s.poll(); assert.equal(s.publicState().votes.users.length, 2);
  sp.now = track('outra'); await s.poll();
  v = s.publicState().votes; assert.equal(v.count, 0); assert.deepEqual(v.users, []);
});

test('overlay recebe os comandos e quem pode pedir e pular', () => {
  const { s } = montar({ who: ['seguidor'], skipWho: ['todos'], skipCommand: '!pular, !next' });
  let o = s.publicState().offer;
  assert.deepEqual([o.command, o.skipCommand, o.who, o.skipWho], ['!musica', '!pular', 'seguidores', '']);
  s.update({ enabled: false, skipEnabled: false }); o = s.publicState().offer;
  assert.deepEqual([o.command, o.skipCommand], ['', '']);
});
