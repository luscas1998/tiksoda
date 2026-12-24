import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Auction } from '../src/auction.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const g = (n, coins, extra = {}) => ({ type: 'gift', user: { id: n, username: n, nickname: n }, giftId: '1', groupId: '0', giftName: 'Rosa', totalCoins: coins, streaking: false, ...extra });
const novo = (dir = mkdtempSync(path.join(os.tmpdir(), 'tiksoda-'))) => { const a = new Auction(dir, { prep: 20, grace: 60, result: 5000 }); a.dir = dir; return a; };
const valendo = async (a) => { a.start({ seconds: 10 }); await wait(50); assert.equal(a.run.phase, 'valendo'); };
const placar = (a) => a.ranking().map((b) => [b.id, b.coins]);

test('soma por pessoa, só conta depois de começar, e avisa quem assumiu a liderança', async () => {
  const a = novo(); const lances = []; a.on('bid', (b) => lances.push([b.user.id, b.tookLead]));
  a.handle(g('cedo', 999)); await valendo(a);
  a.handle(g('ana', 10)); a.handle(g('leo', 15)); a.handle(g('leo', 5)); a.handle(g('ana', 30));
  assert.deepEqual(placar(a), [['ana', 40], ['leo', 20]]);
  assert.deepEqual(lances, [['ana', true], ['leo', true], ['leo', false], ['ana', true]]);
  a.clear();
});

test('empate: ganha quem chegou no valor primeiro', async () => {
  const a = novo(); await valendo(a);
  a.handle(g('ana', 10)); a.handle(g('leo', 20)); a.handle(g('ana', 10));
  assert.equal(a.ranking()[0].id, 'leo'); a.clear();
});

test('combo conta enquanto sobe, sem dobrar, e só a parte depois do início', async () => {
  const a = novo(); const c = (n, streaking) => g('ana', n, { groupId: '77', streaking });
  a.handle(c(3, true)); await valendo(a);
  a.handle(c(5, true)); assert.deepEqual(placar(a), [['ana', 2]]);
  a.handle(c(9, true)); a.handle(c(9, false)); assert.deepEqual(placar(a), [['ana', 6]]);
  a.clear();
});

test('dois presentes iguais sem combo contam os dois', async () => {
  const a = novo(); await valendo(a);
  a.handle(g('ana', 30)); a.handle(g('ana', 30)); assert.deepEqual(placar(a), [['ana', 60]]); a.clear();
});

test('lance atrasado entra na apuração; depois do fim não', async () => {
  const a = novo(); await valendo(a); a.handle(g('ana', 10)); a.end();
  a.handle(g('leo', 50)); await wait(120);
  assert.equal(a.run.phase, 'fim'); a.handle(g('ana', 500));
  assert.equal(a.history[0].winner.id, 'leo'); assert.equal(a.history[0].total, 60); assert.equal(a.ranking()[0].id, 'leo'); a.clear();
});

test('continua com o placar se o app fechar no meio', async () => {
  const a = novo(); await valendo(a); a.handle(g('ana', 10)); clearTimeout(a.timer);
  const b = novo(a.dir); assert.equal(b.run.phase, 'valendo'); assert.deepEqual(placar(b), [['ana', 10]]);
  assert.throws(() => b.start(), /rolando/); b.clear(); assert.equal(novo(a.dir).run.phase, 'parado');
});

test('sem lances termina sem vencedor', async () => {
  const a = novo(); await valendo(a); a.end(); await wait(120);
  assert.equal(a.history[0].winner, null); a.clear();
});
