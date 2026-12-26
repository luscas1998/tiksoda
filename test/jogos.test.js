import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Games } from '../src/games.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = () => mkdtempSync(path.join(tmpdir(), 'tiksoda-jogos-'));
class Sock extends EventEmitter {
  readyState = 1; out = [];
  send(s) { this.out.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.emit('close'); }
  in(m) { this.emit('message', JSON.stringify(m)); }
  get did() { return this.out.filter((m) => m.t === 'do'); }
  ok() { this.in({ t: 'done', id: this.did.at(-1).id, ok: true }); }
}
const READY = { t: 'state', world: true, ready: true, why: '', player: 'Eu', mobs: 0 };
const U = { id: '1', username: 'maria.s', nickname: 'Maria' };
const gift = (o = {}) => ({ type: 'gift', user: U, giftId: '5655', giftName: 'Rosa', coinsEach: 1, repeatCount: 1, totalCoins: 1, streaking: false, ...o });
const MOB = { type: 'mob', id: 'zombie', name: 'Zumbi', count: 1 };
function make(rules = [], ready = true) {
  const g = new Games(dir()); g.configure({ interval: 0.2 });
  rules.forEach((r) => g.create(r));
  const s = new Sock(); g.attach(s); if (ready) s.in(READY);
  return { g, s };
}

test('presente vira ação; combo multiplica só no fim; presente sem regra não faz nada', () => {
  const { g, s } = make([{ trigger: { type: 'gift', giftId: '5655', giftName: 'Rosa' }, action: MOB }]);
  g.handle(gift({ streaking: true, repeatCount: 3 })); g.handle(gift({ giftId: '9' }));
  assert.equal(s.did.length, 0);
  g.handle(gift({ repeatCount: 5, totalCoins: 5 }));
  assert.equal(s.did.length, 1);
  assert.deepEqual([s.did[0].count, s.did[0].who, s.did[0].action.id], [5, 'Maria', 'minecraft:zombie']);
  g.handle(gift({ repeatCount: 900 })); s.ok();
  assert.equal(g.queue[0].count, 20); // limite por envio
});

test('uma ação por vez, com intervalo entre elas', async () => {
  const { g, s } = make([{ trigger: { type: 'follow' }, action: { type: 'fogos' } }]);
  for (let i = 0; i < 3; i++) g.handle({ type: 'follow', user: U });
  assert.equal(s.did.length, 1); s.ok(); assert.equal(s.did.length, 1);
  await wait(260); assert.equal(s.did.length, 2);
});

test('faixa de moedas: vale a mais alta, e o presente com regra própria não conta nela', () => {
  const { g } = make([
    { trigger: { type: 'gift', giftId: '5655', giftName: 'Rosa' }, action: { type: 'cura' } },
    { name: 'baixa', trigger: { type: 'coins', min: 1 }, action: { type: 'raio' } },
    { name: 'alta', trigger: { type: 'coins', min: 100 }, action: { type: 'tnt' } }], false);
  g.handle(gift()); g.handle(gift({ giftId: 'x', coinsEach: 199 })); g.handle(gift({ giftId: 'y', coinsEach: 5 }));
  assert.deepEqual(g.queue.map((q) => q.label), ['Cura completa', 'alta', 'baixa']);
});

test('espera enquanto está morto ou em pausa e não perde a ação', () => {
  const { g, s } = make([{ trigger: { type: 'follow' }, action: MOB }], false);
  s.in({ ...READY, ready: false, why: 'morto' }); g.handle({ type: 'follow', user: U });
  assert.equal(s.did.length, 0);
  s.in(READY); assert.equal(s.did.length, 1);
  s.in({ t: 'done', id: s.did[0].id, ok: false, retry: true }); assert.equal(g.queue.length, 1);
  s.in(READY); assert.equal(s.did.length, 2);
});

test('mundo cheio de monstros: monstro espera e o resto passa', () => {
  const { g, s } = make([{ trigger: { type: 'follow' }, action: MOB }, { trigger: { type: 'share' }, action: { type: 'cura' } }], false);
  g.handle({ type: 'follow', user: U }); g.handle({ type: 'share', user: U });
  s.in({ ...READY, mobs: 25 });
  assert.deepEqual(s.did.map((d) => d.action.type), ['cura']); assert.equal(g.queue.length, 1);
});

test('likes, chat com espera por pessoa, parar tudo e jogo fechado', () => {
  const { g, s } = make([{ trigger: { type: 'likes', amount: 100 }, action: { type: 'cura' } }, { trigger: { type: 'chat', word: '!zumbi' }, action: MOB }], false);
  g.handle({ type: 'like', user: U }, 90, 99); assert.equal(g.queue.length, 0);
  g.handle({ type: 'like', user: U }, 99, 101); assert.equal(g.queue.length, 1);
  g.handle({ type: 'chat', user: U, comment: '!Zumbi agora' }); g.handle({ type: 'chat', user: U, comment: '!zumbi' }); g.handle({ type: 'chat', user: { id: '2' }, comment: '!zumbizinho' });
  assert.equal(g.queue.length, 2);
  g.setMode('parado'); assert.equal(g.queue.length, 0); assert.ok(s.out.some((m) => m.t === 'clear'));
  g.handle({ type: 'like', user: U }, 0, 500); assert.equal(g.queue.length, 0);
  g.setMode('ligado'); s.close(); g.lastSeen = 0; g.handle({ type: 'like', user: U }, 0, 500); assert.equal(g.queue.length, 0);
  assert.throws(() => g.test(g.list()[0].id, U), /não está conectado/);
});

test('comando: o @ não consegue injetar nada e a barra inicial sai', () => {
  const { g, s } = make([{ trigger: { type: 'follow' }, action: { type: 'comando', command: '/say oi {nome}' } }]);
  g.handle({ type: 'follow', user: { username: 'a} run kill @a\n', nickname: 'x' } });
  assert.equal(s.did[0].command, 'say oi arunkilla');
});

test('queda do jogo no meio devolve a ação pra fila; dados estragados são ignorados', () => {
  const { g, s } = make([{ trigger: { type: 'follow' }, action: MOB }]);
  g.handle({ type: 'follow', user: U }); s.close(); assert.equal(g.queue.length, 1); assert.equal(g.busy, null);
  g.store.data.rules.push({ id: 'z', trigger: { type: 'x' } }); g.store.save(); g.reload(); assert.equal(g.list().length, 1);
  assert.throws(() => g.create({ trigger: { type: 'follow' }, action: { type: 'mob', id: 'a b' } }));
});

test('caixa: quantidade por tipo, combo, nome e valor inválido', () => {
  const { g } = make([{ trigger: { type: 'coins', min: 1 }, action: { type: 'caixa', value: 'tnt', count: 5 } }, { trigger: { type: 'follow' }, action: { type: 'caixa', value: 'prisao', count: 10 } }, { trigger: { type: 'share' }, action: { type: 'caixa', value: 'encher', count: 50 } }], false);
  g.configure({ active: 'tnt' });
  g.handle(gift({ repeatCount: 3 })); g.handle(gift({ repeatCount: 500 })); g.handle({ type: 'follow', user: U }); g.handle({ type: 'share', user: U });
  assert.deepEqual(g.queue.map((q) => [q.count, q.label]), [[15, '15x TNT na caixa'], [100, '100x TNT na caixa'], [10, 'Prisão por 10s'], [1, 'Enche a caixa']]);
  assert.throws(() => g.create({ trigger: { type: 'follow' }, action: { type: 'caixa', value: 'toString' } }), /na caixa/);
});

test('avisa quando o mod do jogo é antigo', () => {
  const { g, s } = make(); assert.equal(g.publicState().oldMod, false);
  s.in({ t: 'hello', mod: '1.0.0', mobs: [], items: [], effects: [] }); assert.equal(g.publicState().oldMod, true);
});

test('modos separados: só o ativo reage, trocar limpa a fila e o teste avisa', () => {
  const { g, s } = make([{ trigger: { type: 'follow' }, action: { type: 'cura' } }, { trigger: { type: 'follow' }, action: { type: 'caixa', value: 'tnt' } }], false);
  const ev = { type: 'follow', user: U };
  g.handle(ev); assert.deepEqual(g.queue.map((q) => q.label), ['Cura completa']);
  g.configure({ active: 'tnt' }); assert.equal(g.queue.length, 0); assert.equal(s.out.filter((m) => m.t === 'config').at(-1).mode, 'tnt'); assert.ok(s.out.some((m) => m.t === 'clear'));
  g.handle(ev); assert.deepEqual(g.queue.map((q) => q.label), ['TNT na caixa']);
  assert.throws(() => g.test(g.list()[0].id, U), /Ative o Minecraft Interativo/);
  g.configure({ active: '' }); g.handle(ev); assert.equal(g.queue.length, 0);
  g.reload(); assert.equal(g.config.active, '');
});

test('quem já usava a caixa começa no Minecraft TNT; os outros, no Interativo', () => {
  const { g } = make([{ trigger: { type: 'follow' }, action: { type: 'cura' } }]);
  const old = () => { delete g.store.data.config.active; g.store.save(); g.reload(); return g.config.active; };
  assert.equal(old(), 'interativo');
  g.create({ trigger: { type: 'share' }, action: { type: 'caixa', value: 'tnt' } }); assert.equal(old(), 'tnt');
});

test('cada modo tem seu ritmo e aviso; o registro separa por modo', () => {
  const { g } = make([{ trigger: { type: 'follow' }, action: { type: 'cura' } }], false);
  g.configure({ interval: 3, show: 'titulo' });
  g.configure({ tntInterval: 0.2, tntShow: 'nada' });
  assert.deepEqual([g.config.interval, g.config.show, g.config.tntInterval, g.config.tntShow], [3, 'titulo', 0.2, 'nada']);
  g.note(true, U, 'x', 'y', 'tnt'); assert.equal(g.publicState().log[0].mode, 'tnt');
});
