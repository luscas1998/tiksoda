import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanCommands, mainCommand, matchCommand } from '../src/commands.js';
import { TextToSpeech } from '../src/tts.js';
import { Wheels } from '../src/wheels.js';
import { Session } from '../src/session.js';
import { normalizeSub } from '../src/normalize.js';

const dir = () => mkdtempSync(path.join(os.tmpdir(), 'tiksoda-'));

test('comando aceita maiúscula, acento, espaço depois do ! e pontuação', () => {
  for (const t of ['!musica Evidências', '!música Evidências', '!MUSICA Evidências', '!Mu\u0301sica  Evidências', '! musica Evidências', '！musica Evidências', '  !musica: Evidências']) assert.equal(matchCommand(t, '!musica'), 'Evidências', t);
  assert.equal(matchCommand('!pular!!', '!pular'), '');
  assert.equal(matchCommand('!musica x', '!música'), 'x');
  for (const t of ['musica x', '!musicas x', 'toca !musica x', '', '!', '😂']) assert.equal(matchCommand(t, '!musica'), null, t);
  assert.equal(matchCommand('qualquer', ''), null);
});

test('vários comandos no mesmo campo', () => {
  assert.equal(cleanCommands(' !Musica, !música ,! pedir; !tocar agora,, !'), '!musica, !pedir, !tocar');
  assert.equal(cleanCommands('', '!pular'), '!pular'); assert.equal(cleanCommands(''), '');
  assert.equal(mainCommand('!musica, !pedir'), '!musica');
  assert.equal(matchCommand('!PEDIR abc', '!musica, !pedir'), 'abc');
});

test('TTS e roleta também aceitam as variações', () => {
  const t = new TextToSpeech(dir()); t.update({ command: '!falar, !voz', cooldown: 0 });
  const said = []; t.say = (text) => { said.push(text); return { ok: true }; };
  const u = { id: '1', username: 'ana', nickname: 'Ana' };
  assert.equal(t.handle({ type: 'chat', user: u, comment: 'oi' }, () => 0), null);
  assert.notEqual(t.handle({ type: 'chat', user: u, comment: '!VOZ olá' }, () => 0), null);
  const w = new Wheels(dir(), { exists: () => true });
  const r = w.create({ name: 'R', command: '!roleta, !girar', cooldown: 0, options: [{ label: 'a' }, { label: 'b' }] });
  let n = 0; w.on('spin', () => { n++; });
  for (const comment of ['!Girar', '!ROLETA', 'girar']) w.handle({ type: 'chat', user: u, comment }, () => 0);
  assert.equal(n, 2); assert.equal(r.command, '!roleta, !girar');
});

test('inscrição vira evento e a sessão guarda o total de likes da sala', () => {
  const e = normalizeSub({ user: { id: 7, uniqueId: 'ana', nickname: 'Ana' }, subMonth: 3 });
  assert.deepEqual([e.type, e.months, e.user.nickname], ['sub', 3, 'Ana']);
  const s = new Session(dir()); const user = { id: '1', username: 'ana', nickname: 'Ana' };
  s.record({ type: 'like', user, likeCount: 10, totalLikes: 5000 }); s.record({ type: 'like', user, likeCount: 5, totalLikes: 0 });
  assert.equal(s.data.totals.likes, 15); assert.equal(s.rankings().totals.roomLikes, 5000);
  s.reset('outra'); assert.equal(s.data.totals.roomLikes || 0, 0);
});
