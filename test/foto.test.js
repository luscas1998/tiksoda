import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { decode, toBlocks, silhouette, photoArt, BLOCKS, EMPTY } from '../src/photo.js';
import { Games } from '../src/games.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (rgb, n = 100) => { const data = Buffer.alloc(n * n * 4); for (let i = 0; i < n * n; i++) data.set([...rgb, 255], i * 4); return { width: n, height: n, data }; };
class Sock extends EventEmitter {
  readyState = 1; out = [];
  send(s) { this.out.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.emit('close'); }
  in(m) { this.emit('message', JSON.stringify(m)); }
  of(t) { return this.out.filter((m) => m.t === t); }
}
const READY = { t: 'state', world: true, ready: true, why: '', player: 'Eu', mobs: 0, photo: { place: true, on: false, size: 32 } };
const U = (n) => ({ id: n, username: n, nickname: n, avatar: '' });
const gift = (u, o = {}) => ({ type: 'gift', user: U(u), giftId: '1', giftName: 'Rosa', coinsEach: 1, repeatCount: 1, totalCoins: 1, streaking: false, ...o });
function make(config = {}) {
  const g = new Games(mkdtempSync(path.join(tmpdir(), 'tiksoda-foto-')));
  g.configure({ interval: 0.2, photoSeconds: 0, ...config });
  g.create({ trigger: { type: 'any' }, action: { type: 'foto' } });
  const s = new Sock(); g.attach(s); s.in(READY);
  return { g, s, ok: () => s.in({ t: 'done', id: s.of('do').at(-1).id, ok: true }) };
}

test('abre WebP, JPEG e PNG; recusa o resto', () => {
  const dir = new URL('../public/presentes/', import.meta.url);
  const webp = decode(readFileSync(new URL(readdirSync(dir).find((f) => f.endsWith('.webp')), dir)));
  assert.ok(webp.width > 0 && webp.data.length === webp.width * webp.height * 4);
  const red = plain([142, 33, 33], 20);
  assert.equal(decode(PNG.sync.write(Object.assign(new PNG({ width: 20, height: 20 }), { data: red.data }))).width, 20);
  assert.equal(decode(jpeg.encode(red, 95).data).width, 20);
  assert.throws(() => decode(Buffer.from('<html>nada de foto aqui</html>')));
});

test('círculo com borda, sempre do mesmo tamanho, e a cor vira o bloco certo', () => {
  for (const size of [32, 48, 64]) {
    const d = toBlocks(plain([142, 33, 33]), size);
    assert.equal(d.length, size * size);
    assert.equal(d[0], EMPTY); assert.equal(d[size * size - 1], EMPTY);
    assert.equal(BLOCKS[d[(size / 2) * size + size / 2]], 'red_concrete');
    assert.equal(BLOCKS[d[size / 2]], 'white_concrete'); // borda no topo
  }
  const wide = toBlocks({ width: 300, height: 100, data: plain([8, 10, 15], 300).data.subarray(0, 300 * 100 * 4) }, 48);
  assert.equal(BLOCKS[wide[24 * 48 + 24]], 'black_concrete');
});

test('sem foto vai o boneco', async () => {
  const a = await photoArt(U('maria'), 48);
  assert.deepEqual([...Buffer.from(a.dots, 'base64')], [...toBlocks(silhouette('maria'), 48)]);
});

test('presente manda a foto no tamanho marcado no jogo; a mesma pessoa não ocupa a fila duas vezes', async () => {
  const { g, s, ok } = make();
  g.handle(gift('ana')); await wait(50);
  const m = s.of('do')[0];
  assert.deepEqual([m.action.type, m.who, m.art.size, Buffer.from(m.art.dots, 'base64').length], ['foto', 'ana', 32, 1024]);
  g.handle(gift('leo')); g.handle(gift('leo', { repeatCount: 5 }));
  assert.deepEqual(g.queue.map((q) => q.reason), ['5x Rosa']);
  ok(); await wait(300); assert.equal(s.of('do').length, 2);
});

test('cada foto fica o tempo mínimo e as outras ações passam na frente', async () => {
  const { g, s, ok } = make({ photoSeconds: 60 });
  g.create({ trigger: { type: 'follow' }, action: { type: 'fogos' } });
  g.handle(gift('ana')); await wait(50); ok();
  g.handle(gift('leo')); g.handle({ type: 'follow', user: U('bia') }); await wait(300);
  assert.deepEqual(s.of('do').map((m) => m.action.type), ['foto', 'fogos']);
  assert.equal(g.queue.length, 1);
  ok(); g.erasePhoto(); assert.equal(s.of('erase').length, 1);
  await wait(300); s.in(READY); await wait(50);
  assert.equal(s.of('do').length, 3); // apagou: a próxima já pode entrar
});

test('conexão que cai com a foto no meio não perde nem duplica', async () => {
  const { g, s } = make();
  g.handle(gift('ana')); s.close(); await wait(50);
  assert.equal(s.of('do').length, 0); assert.equal(g.queue.length, 1);
});

test('chat no jogo: presente só no fim do combo, tipos desligados e limite de comentários', () => {
  const { g, s } = make();
  g.say(gift('leo', { streaking: true, repeatCount: 3 })); g.say(gift('leo', { repeatCount: 10 }));
  g.say({ type: 'follow', user: U('bia') }); g.say({ type: 'sub', user: U('ana'), months: 3 }); g.say({ type: 'like', user: U('x') });
  assert.deepEqual(s.of('say').map((m) => [m.kind, m.who, m.text, m.n]), [['gift', 'leo', 'Rosa', 10], ['follow', 'bia', '', 0], ['sub', 'ana', '', 3]]);
  for (let i = 0; i < 50; i++) g.say({ type: 'chat', user: U('x'), comment: 'oi' });
  assert.equal(s.of('say').filter((m) => m.kind === 'chat').length, 8);
  g.configure({ say: { ...g.config.say, follow: false } });
  g.say({ type: 'follow', user: U('bia') });
  assert.equal(s.of('say').filter((m) => m.kind === 'follow').length, 1);
});
