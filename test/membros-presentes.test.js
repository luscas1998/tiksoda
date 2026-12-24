import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Members } from '../src/members.js';
import { MediaLibrary } from '../src/media.js';
import { GiftCatalog } from '../src/gifts.js';

const dir = () => mkdtempSync(path.join(os.tmpdir(), 'tiksoda-'));
const DAY = 86_400_000;

function novo() {
  const d = dir(); mkdirSync(path.join(d, 'midia'));
  for (const f of ['ana.mp4', 'leo.mp4', 'som.mp3']) writeFileSync(path.join(d, 'midia', f), 'x');
  return new Members(d, new MediaLibrary(d));
}
const g = (id, username, giftId = '5655', extra = {}) => ({ type: 'gift', user: { id, username }, giftId, giftName: 'Rose', groupId: '0', streaking: false, repeatCount: 1, ...extra });

test('cada membro mostra o seu vídeo, só com o presente dele', () => {
  const m = novo();
  m.create({ username: '@Ana', giftId: '5655', giftName: 'Rose', file: 'ana.mp4' });
  m.create({ username: 'https://www.tiktok.com/@leo?lang=pt', giftId: '5655', giftName: 'Rose', file: 'leo.mp4', volume: 40 });
  assert.deepEqual(m.handle(g('1', 'ana')).map((p) => p.url), ['/midia/ana.mp4']);
  assert.deepEqual(m.handle(g('2', 'leo')).map((p) => [p.url, p.volume]), [['/midia/leo.mp4', 40]]);
  assert.equal(m.handle(g('1', 'ana', '99')).length, 0);
  assert.equal(m.handle(g('3', 'bia')).length, 0);
});

test('combo mostra uma vez; continua valendo se a pessoa trocar de @', () => {
  const m = novo(); const r = m.create({ username: 'ana', giftId: '5655', giftName: 'Rose', file: 'ana.mp4' });
  const c = (n, streaking) => m.handle(g('1', 'ana', '5655', { groupId: '7', repeatCount: n, streaking })).length;
  assert.deepEqual([c(1, true), c(2, true), c(3, false)], [1, 0, 0]);
  assert.equal(m.handle(g('1', 'ana_nova')).length, 1);
  assert.equal(m.handle(g('9', 'ana')).length, 0);
  m.update(r.id, { username: 'outra' });
  assert.equal(m.handle(g('1', 'ana_nova')).length, 0);
  assert.equal(m.handle(g('5', 'outra')).length, 1);
  m.update(r.id, { enabled: false }); assert.equal(m.handle(g('5', 'outra')).length, 0);
});

test('recusa vínculo incompleto, repetido ou com áudio', () => {
  const m = novo(); const ok = { username: 'ana', giftId: '1', giftName: 'Rose', file: 'ana.mp4' };
  m.create(ok);
  assert.throws(() => m.create(ok), /já tem/);
  assert.throws(() => m.create({ ...ok, username: '' }), /@/);
  assert.throws(() => m.create({ ...ok, giftId: '2', file: 'som.mp3' }), /vídeo/);
  assert.throws(() => m.create({ ...ok, giftId: '', giftName: '' }), /presente/);
});

const P = (id, coins = 1) => ({ id, name: `P${id}`, coins, image: '' });
test('presente que sai do TikTok é desativado e reativa se voltar', () => {
  const c = new GiftCatalog(dir(), 'nao-existe'); const t = Date.now();
  c.importMany([P('1'), P('2')], 'BR', t);
  const r = c.importMany([P('1', 5), P('3')], 'BR', t + DAY);
  assert.deepEqual([r.total, r.off, r.added, r.removed], [2, 1, 1, 1]);
  assert.equal(c.get('1').coins, 5);
  assert.equal(c.list().find((x) => x.id === '2').off, true);
  assert.equal(c.importMany([P('1'), P('2'), P('3')], 'BR', t + 2 * DAY).back, 1);
});

test('lista de outro país não desativa os do seu; os recebidos na live ficam', () => {
  const c = new GiftCatalog(dir(), 'nao-existe'); const t = Date.now();
  c.importMany([P('1')], 'BR', t);
  c.learn({ type: 'gift', giftId: '8', giftName: 'Visto', coinsEach: 9, giftImage: '' });
  assert.equal(c.importMany([P('2')], 'ID', t + DAY).off, 0);
  // Depois de um mês a lista antiga do outro país deixa de valer.
  const r = c.importMany([P('1')], 'BR', t + 40 * DAY);
  assert.deepEqual(c.list().filter((x) => x.off).map((x) => x.id).sort(), ['2', '8']); assert.equal(r.total, 1);
});

test('a lista que acompanha o app já vem com ícone e valor', () => {
  const c = new GiftCatalog(dir(), new URL('../public/presentes', import.meta.url).pathname.replace(/^\/(\w:)/, '$1').replaceAll('%20', ' '));
  const rose = c.list().find((x) => x.id === '5655');
  assert.equal(rose.coins, 1); assert.match(rose.image, /^\/presentes\/5655\.webp/);
  assert.ok(c.list().length > 900); assert.ok(c.list().every((x) => x.image.startsWith('/presentes/')));
  const ev = { type: 'gift', giftId: '5655', coinsEach: 0, totalCoins: 0, repeatCount: 3 }; c.complete(ev);
  assert.equal(ev.totalCoins, 3);
});
