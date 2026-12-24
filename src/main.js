// Começo do app. Confere se já tem um TikSoda aberto ANTES de carregar o resto,
// pra dois nunca mexerem nos mesmos dados nem no mesmo login do Spotify.
import { VERSION, PORT, PANEL_URL, OPEN_PANEL, setupLog, openPanel } from './app.js';
import { claimPort } from './instance.js';

setupLog();

claimPort(PORT, VERSION).then(async (what) => {
  if (what === 'abrir') { await import('./server.js'); return; }
  if (what === 'mostrar') {
    console.log('O TikSoda já está aberto.');
    if (OPEN_PANEL) openPanel(PANEL_URL);
    setTimeout(() => process.exit(0), 1500);
    return;
  }
  console.error(`A porta ${PORT} está sendo usada por outro programa.`);
  process.exit(1);
}).catch((err) => { console.error('Não consegui abrir o TikSoda:', err); process.exit(1); });
