import http from 'node:http';

// Só um TikSoda por vez, e ele fecha sozinho quando ninguém mais está usando.

function call(port, method, path, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, timeout, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => { try { resolve(JSON.parse(text)); } catch { resolve(null); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('sem resposta')));
    req.on('error', reject);
    req.end();
  });
}

// Quem está na porta: 'livre', 'outro' (outro programa ou travado) ou a versão do TikSoda aberto.
async function whoIsThere(port) {
  try {
    const s = await call(port, 'GET', '/api/status');
    return s?.version && Array.isArray(s.overlays) ? { version: s.version } : 'outro';
  } catch (err) { return err.code === 'ECONNREFUSED' ? 'livre' : 'outro'; }
}

// Decide o que fazer ao abrir:
//  'abrir'    porta livre (ou outra versão estava aberta e foi fechada)
//  'mostrar'  o mesmo TikSoda já está aberto: só mostra o painel dele
//  'ocupada'  outro programa usa a porta
export async function claimPort(port, version, waitMs = 10_000) {
  const there = await whoIsThere(port);
  if (there === 'livre') return 'abrir';
  if (there === 'outro') return 'ocupada';
  if (there.version === version) return 'mostrar';
  await call(port, 'POST', '/api/sair').catch(() => {});
  for (const end = Date.now() + waitMs; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 250));
    if (await whoIsThere(port) === 'livre') return 'abrir';
  }
  return 'mostrar';
}

// Chama onIdle quando passa graceMs seguidos sem painel, sem overlay e sem live.
// Antes de o primeiro painel conectar, espera mais (o PC pode estar lento ao ligar).
export function watchIdle({ inUse, graceMs, firstMs = Math.max(graceMs, 180_000), onIdle }) {
  let last = Date.now();
  let used = false;
  const timer = setInterval(() => {
    if (inUse()) { last = Date.now(); used = true; return; }
    if (Date.now() - last >= (used ? graceMs : firstMs)) { clearInterval(timer); onIdle(); }
  }, Math.min(2000, graceMs / 4));
  timer.unref();
  return { touch() { last = Date.now(); } };
}
