import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatTest } from '../src/chatTest.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('chat falso manda mensagens, para na hora e não duplica se ligar duas vezes', async () => {
  const c = new ChatTest({ min: 5, max: 5, total: 5000 }); const evs = []; const st = [];
  c.on('event', (e) => evs.push(e)); c.on('state', (s) => st.push(s));
  c.start(); c.start(); for (let i = 0; i < 100 && !(evs.length > 5 && evs.some((e) => e.type === 'gift')); i++) await wait(30); c.stop(); const n = evs.length; await wait(50);
  assert.ok(n > 5); assert.equal(evs.length, n); assert.deepEqual(st, [true, false]);
  assert.ok(evs.every((e) => e.simulated)); assert.ok(evs.some((e) => e.type === 'gift')); assert.equal(evs[0].type, 'chat');
});

test('chat falso para sozinho', async () => {
  const c = new ChatTest({ min: 5, max: 5, total: 40 }); c.start(); await wait(200); assert.equal(c.running, false);
});
