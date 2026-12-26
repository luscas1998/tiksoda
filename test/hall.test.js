import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HallOfFame } from '../src/hall.js';
import { Games } from '../src/games.js';

const dir = () => mkdtempSync(path.join(os.tmpdir(), 'tiksoda-'));
const user = (n, extra) => ({ id: n, username: n, nickname: n, avatar: '', ...extra });
const gift = (n, giftId, giftName, coinsEach, repeatCount = 1, extra = {}) => ({ type: 'gift', user: user(n), giftId, giftName, giftImage: '', coinsEach, repeatCount, totalCoins: coinsEach * repeatCount, streaking: false, ...extra });

test('hall guarda o presente mais caro de cada pessoa e quantas vezes', () => {
  const h = new HallOfFame(dir());
  h.record(gift('ana', '1', 'Rosa', 1, 50));
  h.record(gift('leo', '2', 'Leão', 29999)); h.record(gift('leo', '1', 'Rosa', 1, 9)); h.record(gift('leo', '2', 'Leão', 29999, 2));
  h.record(gift('ana', '3', 'Chapéu', 99));
  h.record(gift('bia', '4', 'Universo', 44999, 1, { simulated: true })); h.record(gift('bia', '4', 'Universo', 44999, 1, { streaking: true }));
  assert.deepEqual(h.publicState().presentes.map((p) => [p.username, p.giftName, p.count]), [['leo', 'Leão', 3], ['ana', 'Chapéu', 1]]);
});

test('hall soma Heart Me e guarda os meses de inscrição, e volta depois de fechar', () => {
  const d = dir(); const h = new HallOfFame(d);
  h.record(gift('ana', '7934', 'Heart Me', 1)); h.record(gift('ana', '7934', 'Heart Me', 1, 2)); h.record(gift('leo', '9', 'Heart me', 1));
  h.record({ type: 'sub', user: user('leo'), months: 5 }); h.record({ type: 'sub', user: user('ana'), months: 0 }); h.record({ type: 'sub', user: user('ana'), months: 0 });
  h.flush();
  const s = new HallOfFame(d).publicState();
  assert.deepEqual(s.heartme.map((p) => [p.username, p.count]), [['ana', 3], ['leo', 1]]);
  assert.deepEqual(s.inscritos.map((p) => [p.username, p.months]), [['leo', 5], ['ana', 1]]);
  h.data.inscritos.ana.at -= 30 * 24 * 60 * 60_000; h.record({ type: 'sub', user: user('ana'), months: 0 });
  assert.equal(h.data.inscritos.ana.months, 2);
  h.reset('heartme');
  assert.equal(h.publicState().heartme.length, 0); assert.equal(h.publicState().inscritos.length, 2);
});

test('hall guarda a foto no PC', async () => {
  const real = globalThis.fetch; const d = dir();
  globalThis.fetch = async () => new Response(Buffer.from('foto'), { headers: { 'content-type': 'image/webp' } });
  try {
    const h = new HallOfFame(d);
    h.record({ ...gift('ana', '3', 'Chapéu', 99), user: user('ana', { avatar: 'https://p16.tiktokcdn.com/a.webp' }) });
    await new Promise((r) => setTimeout(r, 100));
    assert.match(h.publicState().presentes[0].avatar, /^\/hall-fotos\/\w+\.img/);
    assert.equal(readdirSync(h.dir).length, 1);
  } finally { globalThis.fetch = real; }
});

test('"qualquer presente" acontece junto com a ação própria e com a faixa de moedas', () => {
  const g = new Games(dir()); g.lastSeen = Date.now();
  const nova = (trigger, name, count = 1) => g.create({ name, trigger, action: { type: 'tnt', count } });
  nova({ type: 'gift', giftId: '1', giftName: 'Rosa' }, 'rosa'); nova({ type: 'coins', min: 10 }, 'faixa'); nova({ type: 'any' }, 'todos', 2);
  g.handle(gift('ana', '1', 'Rosa', 1, 3)); assert.deepEqual(g.queue.map((q) => [q.label, q.count]), [['rosa', 3], ['todos', 6]]);
  g.queue = []; g.handle(gift('ana', '3', 'Chapéu', 99)); assert.deepEqual(g.queue.map((q) => q.label), ['faixa', 'todos']);
  g.queue = []; g.handle(gift('ana', '8', 'Outro', 5)); assert.deepEqual(g.queue.map((q) => q.label), ['todos']);
  g.queue = []; g.handle(gift('ana', '8', 'Outro', 5, 1, { streaking: true })); assert.equal(g.queue.length, 0);
});
