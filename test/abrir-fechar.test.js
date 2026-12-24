import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { claimPort } from '../src/instance.js';
import { VERSION } from '../src/app.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// TIKSODA_EXE=caminho testa o exe pronto em vez do código.
const [CMD, ARGS] = process.env.TIKSODA_EXE ? [process.env.TIKSODA_EXE, []] : [process.execPath, ['src/main.js']];
function abrir(t, port, env = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'tiksoda-'));
  writeFileSync(path.join(dir, 'config.json'), '{"autoConnect":false}');
  const p = spawn(CMD, ARGS, { env: { ...process.env, PORT: port, TIKSODA_DATA: dir, TIKSODA_SEM_PAINEL: '1', ...env }, stdio: 'ignore' });
  p.fim = new Promise((r) => p.on('exit', r));
  t.after(() => p.kill());
  return p;
}
const noAr = async (port) => {
  for (let i = 0; i < 100; i++) { try { return await (await fetch(`http://127.0.0.1:${port}/api/status`)).json(); } catch { await wait(150); } }
  throw new Error('não abriu');
};
const saiu = (p, ms) => Promise.race([p.fim.then(() => true), wait(ms).then(() => false)]);

// Cada teste usa a sua porta, então rodam juntos.
describe('abrir e fechar', { concurrency: true }, () => {
test('abrir duas vezes: o segundo sai sozinho e o primeiro continua', async (t) => {
  const a = abrir(t, 3351); await noAr(3351);
  const b = abrir(t, 3351);
  assert.equal(await saiu(b, 15_000), true, 'segundo processo ficou preso');
  assert.equal(a.exitCode, null); assert.equal((await noAr(3351)).version, VERSION);
});

test('dois abertos ao mesmo tempo: sobra só um', async (t) => {
  const ps = [abrir(t, 3352), abrir(t, 3352)]; await noAr(3352); await wait(5000);
  assert.equal(ps.filter((p) => p.exitCode === null).length, 1);
});

test('versão antiga aberta é fechada e a nova assume', async (t) => {
  let pediu = false;
  const velho = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/sair') { pediu = true; res.end('{}'); setTimeout(() => { velho.close(); velho.closeAllConnections(); }, 600); return; }
    res.end(JSON.stringify({ version: '0.7.0', overlays: [] }));
  });
  t.after(() => velho.close());
  await new Promise((r) => velho.listen(3353, '127.0.0.1', r));
  assert.equal(await claimPort(3353, VERSION), 'abrir'); assert.equal(pediu, true);
});

test('outro programa na porta não é fechado', async (t) => {
  const pedidos = [];
  const outro = createServer((req, res) => { pedidos.push(req.method); res.end('oi'); });
  t.after(() => outro.close());
  await new Promise((r) => outro.listen(3354, '127.0.0.1', r));
  assert.equal(await claimPort(3354, VERSION), 'ocupada'); assert.deepEqual(pedidos, ['GET']);
});

test('fecha sozinho só depois que o último painel ou overlay sai', async (t) => {
  const p = abrir(t, 3355, { TIKSODA_FECHAR_MS: '2000' }); await noAr(3355);
  const ws = new WebSocket('ws://127.0.0.1:3355/ws'); await new Promise((r) => ws.on('open', r));
  assert.equal(await saiu(p, 5000), false, 'fechou com overlay aberto');
  ws.close();
  assert.equal(await saiu(p, 8000), true, 'não fechou sozinho');
});
});
