import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Videos, parseLink } from '../src/videos.js';

const ID = (n) => String(n).padEnd(11, 'x');
const link = (n) => `https://youtu.be/${ID(n)}`;
const chat = (n, comment, roles = {}) => ({ type: 'chat', user: { id: n, username: n, nickname: n, roles }, comment });
const gift = (n, extra = {}) => ({ type: 'gift', user: { id: n, username: n, nickname: n }, giftId: '1', giftName: 'Rosa', repeatCount: 1, streaking: false, ...extra });

function montar(cfg = {}, dir = mkdtempSync(path.join(os.tmpdir(), 'tiksoda-'))) {
  const v = new Videos(dir);
  v.update({ cooldown: 0, prioGift: { giftId: '1', giftName: 'Rosa' }, ...cfg });
  v.byLink = async (l) => ({ id: l.id, title: `Video ${l.id}`, author: 'Canal', image: '', length: 0, start: l.start, vertical: l.vertical });
  const say = async (n, c, roles) => { const r = v.handle(chat(n, c, roles), () => 0); await v.chain; return r; };
  const motivo = () => v.history.at(-1).reason;
  return { v, say, motivo, dir };
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

test('entende os links do YouTube e recusa os outros', () => {
  const id = 'jNQXAC9IVRw';
  for (const l of [`https://www.youtube.com/watch?v=${id}`, `youtube.com/watch?app=x&v=${id}`, `https://youtu.be/${id}?si=abc`, `https://m.youtube.com/live/${id}`, `olha https://music.youtube.com/watch?v=${id}`]) assert.equal(parseLink(l)?.id, id, l);
  assert.deepEqual(parseLink(`https://www.youtube.com/shorts/${id}`), { id, start: 0, vertical: true });
  assert.equal(parseLink(`https://youtu.be/${id}?t=1m30s`).start, 90);
  assert.equal(parseLink(`https://youtu.be/${id}?t=45`).start, 45);
  for (const l of [`https://youtube.com.golpe.net/watch?v=${id}`, `https://golpe.net/youtube.com/${id}`, 'youtube', 'https://youtu.be/curto', '']) assert.equal(parseLink(l), null, l);
});

test('nada vai pra tela sem o dono aceitar', async () => {
  const { v, say } = montar();
  v.setPlayers(1);
  assert.equal(await say('ana', `!Vídeo ${link('a')}`), true);
  assert.equal(v.requests.length, 1); assert.equal(v.queue.length, 0); assert.equal(v.now, null);
  await v.approve(v.requests[0].uid);
  assert.equal(v.now.video.id, ID('a')); assert.equal(v.requests.length, 0);
});

test('recusado some e não toca', async () => {
  const { v, say } = montar();
  v.setPlayers(1);
  await say('ana', `!video ${link('a')}`);
  v.remove(v.requests[0].uid);
  assert.equal(v.requests.length + v.queue.length, 0); assert.equal(v.now, null);
});

test('pedido por nome sem chave espera o link do dono', async () => {
  const { v, say } = montar();
  await say('ana', '!video gato tocando piano');
  const { uid, video } = v.requests[0];
  assert.equal(video, null);
  await assert.rejects(v.approve(uid), /Cole o link/);
  await assert.rejects(v.approve(uid, 'https://exemplo.com/x'), /link do YouTube/);
  await v.approve(uid, link('g'));
  assert.equal(v.queue[0].video.id, ID('g')); assert.equal(v.queue[0].user.id, 'ana');
});

test('sem overlay aberto a fila espera', async () => {
  const { v } = montar();
  await v.add(link('a'));
  assert.equal(v.now, null); assert.equal(v.queue.length, 1);
  v.setPlayers(1);
  assert.equal(v.now.video.id, ID('a'));
});

test('sai no tempo máximo, contando do ponto em que o link começa, e vem o próximo', async () => {
  const { v } = montar({ maxSeconds: 60 });
  v.setPlayers(1);
  await v.add(`${link('a')}?t=100`); await v.add(link('b'));
  const { uid } = v.now;
  v.report({ uid, state: 'tocando', pos: 159 }); assert.equal(v.now.uid, uid);
  v.report({ uid, state: 'tocando', pos: 160 }); assert.equal(v.now, null);
  v.report({ uid, state: 'fim' }); // aviso atrasado do que já saiu
  await espera(1100);
  assert.equal(v.now.video.id, ID('b'));
  v.report({ uid, state: 'fim' }); assert.equal(v.now.video.id, ID('b'));
});

test('!pular tira o vídeo por votos, um por pessoa; moderador tira na hora; sem vídeo o comando é da música', async () => {
  const { v, say } = montar({ skipVotes: 2 });
  assert.equal(await say('ana', '!pular'), false);
  v.setPlayers(1);
  await v.add(link('a'));
  assert.equal(await say('ana', '!pular'), true); await say('ana', '!pular');
  assert.ok(v.now); await say('leo', '!pular'); assert.equal(v.now, null);
  await v.add(link('b')); await espera(1100);
  await say('mod', '!pular', { moderador: true }); assert.equal(v.now, null);
});

test('presente fura a fila, mas ainda precisa ser aceito; recusado recebe de volta', async () => {
  const { v, say } = montar();
  await say('ana', `!video ${link('a')}`); await say('leo', `!video ${link('b')}`);
  v.handle(gift('leo'), () => 0);
  assert.deepEqual(v.requests.map((p) => p.user.id), ['leo', 'ana']); assert.equal(v.queue.length, 0);
  assert.equal(v.wallets.leo, undefined);
  v.remove(v.requests[0].uid); assert.equal(v.wallets.leo, 1);
  await say('leo', `!video ${link('c')}`);
  assert.equal(v.requests[0].user.id, 'leo'); assert.equal(v.wallets.leo, undefined);
});

test('vídeo que o YouTube não deixa tocar devolve o fura-fila', async () => {
  const { v, say } = montar();
  v.setPlayers(1);
  v.handle(gift('leo'), () => 0);
  await say('leo', `!video ${link('b')}`); await v.approve(v.requests[0].uid);
  v.report({ uid: v.now.uid, error: 150 });
  assert.equal(v.now, null); assert.equal(v.wallets.leo, 1);
});

test('filtros: quem pode, limite por pessoa, espera, palavra, repetido e outros sites', async () => {
  const { v, say, motivo } = montar({ who: ['seguidor'] });
  await say('ana', `!video ${link('a')}`); assert.match(motivo(), /só seguidores/);
  v.update({ who: ['todos'], blockedWords: 'terror', ignoredUsers: '@chato' });
  await say('ana', '!video filme de TERROR'); assert.match(motivo(), /palavra/);
  await say('chato', `!video ${link('a')}`); assert.match(motivo(), /ignorado/);
  await say('ana', '!video https://exemplo.com/v'); assert.match(motivo(), /YouTube/);
  await say('ana', `!video ${link('a')}`); await say('ana', `!video ${link('b')}`); assert.match(motivo(), /já tem 1/);
  await say('leo', `!video ${link('a')}`); assert.match(motivo(), /já foi pedido/);
  v.update({ cooldown: 60, maxPerUser: 5 });
  await say('ana', `!video ${link('c')}`); assert.match(motivo(), /espere/);
  assert.equal(v.requests.length, 1);
});

test('fila, pedidos e fura-filas voltam se o app fechar; a chave não sai do PC', async () => {
  const { v, say, dir } = montar();
  v.setPlayers(1);
  await v.add(link('a')); await v.add(link('b')); await say('ana', `!video ${link('c')}`); v.handle(gift('leo'), () => 0);
  v.google = async () => ({});
  await v.setKey('A'.repeat(39));
  assert.ok(!JSON.stringify([v.publicState(), v.config]).includes('AAAA')); assert.ok(!readFileSync(path.join(dir, 'videos.json'), 'utf8').includes('AAAA'));
  const w = new Videos(dir);
  assert.deepEqual(w.queue.map((p) => p.video.id), [ID('a'), ID('b')]); assert.equal(w.requests.length, 1); assert.equal(w.wallets.leo, 1); assert.equal(w.hasKey, true);
});

test('música só volta quando não tem mais vídeo', async () => {
  const { v } = montar(); const avisos = [];
  v.on('playing', () => avisos.push('toca')); v.on('free', () => avisos.push('livre'));
  v.setPlayers(1);
  await v.add(link('a')); await v.add(link('b'));
  v.report({ uid: v.now.uid, state: 'tocando', pos: 1 }); v.report({ uid: v.now.uid, state: 'fim' }); await espera(1100);
  v.report({ uid: v.now.uid, state: 'tocando', pos: 1 }); assert.deepEqual(avisos, ['toca', 'toca']);
  v.report({ uid: v.now.uid, state: 'fim' }); await espera(1100);
  assert.deepEqual(avisos, ['toca', 'toca', 'livre']);
});
