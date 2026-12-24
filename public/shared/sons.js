// Efeitos sonoros do TikSoda. São gerados na hora pelo próprio navegador (WebAudio),
// então não existe arquivo de áudio nem som de terceiros.
let ctx = null;
let master = null;
let volume = 0.7;
let enabled = true;
const last = {};

function start() {
  if (ctx) return;
  ctx = new AudioContext();
  master = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor(); // vários sons juntos não estouram
  master.connect(limiter).connect(ctx.destination);
  // No navegador comum o som só é liberado depois de um clique. No LIVE Studio e no OBS não precisa.
  addEventListener('pointerdown', () => ctx.resume());
}

// Nota: sobe rápido e some aos poucos. `to` desliza a frequência.
function note(freq, at, dur, { type = 'triangle', vol = 0.3, to = 0, attack = 0.006 } = {}) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// Chiado filtrado: vento, brilho, palmas.
function noise(at, dur, { from = 2000, to = from, vol = 0.2, q = 1, attack = 0.02 } = {}) {
  const t = ctx.currentTime + at;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  src.buffer = buffer;
  f.type = 'bandpass'; f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

const SONS = {
  // Música
  pedido() { note(659, 0, 0.22); note(988, 0.09, 0.35); },
  voto() { note(392, 0, 0.1, { type: 'square', vol: 0.25 }); note(330, 0.07, 0.15, { type: 'square', vol: 0.25 }); },
  pular() { noise(0, 0.45, { from: 3200, to: 260, vol: 0.5, q: 1.4 }); note(720, 0, 0.4, { type: 'sawtooth', to: 150, vol: 0.14 }); note(196, 0.36, 0.3, { vol: 0.35 }); },
  furafila() { note(988, 0, 0.09, { type: 'square', vol: 0.13 }); note(1319, 0.08, 0.5, { type: 'square', vol: 0.13 }); note(2637, 0.08, 0.4, { type: 'sine', vol: 0.1 }); },
  especial() {
    [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => note(f, i * 0.075, 0.5, { vol: 0.24 }));
    [523, 659, 784, 1047].forEach((f) => note(f, 0.5, 1.6, { vol: 0.13, attack: 0.05 }));
    noise(0.4, 1.3, { from: 6000, to: 11000, vol: 0.07, q: 0.7, attack: 0.3 });
    [2093, 2637, 3136, 4186].forEach((f, i) => note(f, 0.7 + i * 0.12, 0.5, { type: 'sine', vol: 0.07 }));
  },
  // Leilão
  preparar() { note(440, 0, 0.22, { type: 'square', vol: 0.5 }); },
  comecou() { [523, 784, 1047].forEach((f) => note(f, 0, 0.8, { type: 'sawtooth', vol: 0.3 })); noise(0, 0.3, { from: 800, to: 5000, vol: 0.2 }); },
  lance() { note(1047, 0, 0.1, { type: 'sine', vol: 0.25 }); note(1568, 0.06, 0.25, { type: 'sine', vol: 0.22 }); },
  lider() { [784, 1047, 1319].forEach((f, i) => note(f, i * 0.07, 0.35, { type: 'square', vol: 0.11 })); },
  tic() { note(1900, 0, 0.07, { type: 'square', vol: 0.8, attack: 0.001 }); noise(0, 0.05, { from: 4200, vol: 1, q: 1, attack: 0.001 }); },
  tac() { note(1250, 0, 0.09, { type: 'square', vol: 0.8, attack: 0.001 }); noise(0, 0.05, { from: 2400, vol: 1, q: 1, attack: 0.001 }); },
  tique() { note(880, 0, 0.12, { type: 'square', vol: 0.7 }); note(110, 0, 0.25, { type: 'sine', vol: 1, to: 60 }); },
  tiquefinal() { note(1319, 0, 0.18, { type: 'square', vol: 0.9 }); note(130, 0, 0.3, { type: 'sine', vol: 1, to: 55 }); },
  tempo() { [98, 147, 196, 233].forEach((f) => note(f, 0, 1.8, { type: 'triangle', vol: 0.3 })); noise(0, 1.2, { from: 4000, to: 900, vol: 0.12, q: 0.6 }); },
  vencedor() {
    [[523, 0], [523, 0.14], [523, 0.28], [698, 0.42], [659, 0.7], [698, 0.84], [784, 0.98]].forEach(([f, t]) => { note(f, t, 0.3, { type: 'sawtooth', vol: 0.12 }); note(f * 1.5, t, 0.3, { vol: 0.12 }); });
    [523, 659, 784, 1047].forEach((f) => note(f, 1.2, 1.8, { type: 'sawtooth', vol: 0.08 }));
    noise(1.2, 1.8, { from: 3000, to: 2200, vol: 0.14, q: 0.5, attack: 0.1 });
  },
};

export function configurarSons(opts = {}) {
  if ('ligado' in opts) enabled = !!opts.ligado;
  if ('volume' in opts) volume = Math.min(1, Math.max(0, Number(opts.volume) / 100 || 0));
}

export async function tocarSom(nome) {
  if (!enabled || !volume || !SONS[nome]) return;
  const now = performance.now();
  if (now - (last[nome] ?? -1000) < 120) return; // rajada de eventos iguais vira um som só
  last[nome] = now;
  start();
  if (ctx.state !== 'running') {
    await ctx.resume();
    if (performance.now() - now > 500) return; // liberado tarde demais: não toca tudo acumulado
  }
  master.gain.value = volume;
  SONS[nome]();
}

// Overlays: ?sons=0 desliga · ?volume=50. A prévia do painel nunca toca.
export function sonsDoLink(params) {
  if (params.get('previa') === '1' || params.get('sons') === '0') configurarSons({ ligado: false });
  if (params.has('volume')) configurarSons({ volume: params.get('volume') });
  return params.has('volume');
}
