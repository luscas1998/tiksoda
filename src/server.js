import express from 'express';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, PACKAGED, VERSION, PORT, PANEL_URL, OPEN_PANEL, openPanel, openFolder, shortcutsSupported, shortcutExists, setShortcut } from './app.js';
import { watchIdle } from './instance.js';
import { WebSocketServer } from 'ws';
import { LiveManager } from './live.js';
import { simulate, simulateCombo } from './simulate.js';
import { OVERLAYS } from './overlays.js';
import { Session } from './session.js';
import { GiftCatalog } from './gifts.js';
import { MediaLibrary } from './media.js';
import { ActionRules } from './actions.js';
import { GiftGoals } from './goals.js';
import { MonthlyRanking } from './monthly.js';
import { importTikTokGifts } from './giftImport.js';
import { TextToSpeech } from './tts.js';
import { Wheels } from './wheels.js';
import { Spotify } from './spotify.js';
import { HallOfFame } from './hall.js';
import { Videos } from './videos.js';
import { Auction } from './auction.js';
import { Members } from './members.js';
import { ChatTest } from './chatTest.js';
import { Games } from './games.js';
import { BASIC } from './gameLists.js';

const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

// ---------- configuração salva em disco ----------
function loadConfig() {
  try { return JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}
// username: o @ da live (fica salvo até você trocar)
// autoConnect: conectar sozinho quando o app abre · autoRetry: esperar a live começar / reconectar se cair
// autoClose: fechar o app quando não tem painel, overlay nem live (só no .exe)
function publicConfig() { return { autoConnect: true, autoRetry: true, autoClose: true, ...loadConfig() }; }
function saveConfig(patch) {
  const cfg = { ...loadConfig(), ...patch };
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  return cfg;
}

// ---------- servidor web ----------
let idle = null;
const app = express();
app.use(express.json());
app.use((_req, _res, next) => { idle?.touch(); next(); }); // alguém usando: adia o fechar sozinho
app.use('/shared', express.static(path.join(ROOT, 'public/shared')));
app.use('/painel', express.static(path.join(ROOT, 'public/panel')));
app.get('/favicon.ico', (_req, res) => res.sendFile(path.join(ROOT, 'public/shared/icon.ico')));
app.get('/', (_req, res) => res.redirect('/painel/'));

// Cada meta de presente tem seu próprio link.
app.get('/overlay/meta/:id', (_req, res) => res.sendFile(path.join(ROOT, 'public/overlay', 'meta.html')));
// Cada roleta também.
app.get('/overlay/roleta/:id', (_req, res) => res.sendFile(path.join(ROOT, 'public/overlay', 'roleta.html')));

app.get('/overlay/:slug', (req, res) => {
  const ov = OVERLAYS.find((o) => o.slug === req.params.slug && o.ready && !o.tab);
  if (!ov) return res.status(404).send('Overlay não encontrado.');
  res.sendFile(path.join(ROOT, 'public/overlay', `${ov.file || ov.slug}.html`));
});

const live = new LiveManager();
const session = new Session(DATA_DIR);
const PRESENTES = path.join(ROOT, 'public/presentes');
const gifts = new GiftCatalog(DATA_DIR, PRESENTES);
const media = new MediaLibrary(DATA_DIR);
const actions = new ActionRules(DATA_DIR, media);
const goals = new GiftGoals(DATA_DIR, media);
const monthly = new MonthlyRanking(DATA_DIR);
const hall = new HallOfFame(DATA_DIR);
const tts = new TextToSpeech(DATA_DIR);
const wheels = new Wheels(DATA_DIR, media);
const spotify = new Spotify(DATA_DIR, PORT);
const videos = new Videos(DATA_DIR);
const auction = new Auction(DATA_DIR);
const members = new Members(DATA_DIR, media);
const chatTest = new ChatTest();
const games = new Games(DATA_DIR);
let config = loadConfig();
live.autoRetry = publicConfig().autoRetry;

// Quantos coins a pessoa já mandou nesta live (pra regras "só quem mandou presente").
const coinsOf = (user) => session.data.users[user?.id || user?.username]?.coins || 0;

app.use('/midia', express.static(media.dir, { fallthrough: false }));
// Ícones dos presentes: primeiro os baixados neste PC, depois os que acompanham o app.
app.use('/presentes', express.static(gifts.dir, { maxAge: '7d' }), express.static(PRESENTES, { maxAge: '7d' }));
app.use('/hall-fotos', express.static(hall.dir, { maxAge: '7d', setHeaders: (res) => { res.setHeader('Content-Type', 'image/webp'); res.setHeader('X-Content-Type-Options', 'nosniff'); } }));
app.use('/tts-audio', express.static(tts.dir, { fallthrough: false }));
const recent = [];
const RECENT_MAX = 50;

app.get('/api/status', (_req, res) => {
  res.json({ status: live.status, config: publicConfig(), overlays: OVERLAYS, port: PORT, version: VERSION, dataDir: DATA_DIR, packaged: PACKAGED });
});

// ---------- configurações gerais ----------
// username: o @ da live (fica salvo até você trocar)
// autoConnect: conectar sozinho quando o app abre · autoRetry: esperar a live começar / reconectar se cair

app.get('/api/config', (_req, res) => res.json(publicConfig()));
app.put('/api/config', (req, res) => {
  const b = req.body || {};
  const patch = {};
  if ('username' in b) patch.username = String(b.username || '').replace(/^@/, '').trim().slice(0, 60);
  if ('autoConnect' in b) patch.autoConnect = !!b.autoConnect;
  if ('autoRetry' in b) patch.autoRetry = !!b.autoRetry;
  if ('autoClose' in b) patch.autoClose = !!b.autoClose;
  config = saveConfig(patch);
  live.autoRetry = publicConfig().autoRetry;
  res.json(publicConfig());
});

app.post('/api/abrir-pasta', (_req, res) => { openFolder(DATA_DIR); res.json({ ok: true }); });

// Atalhos na área de trabalho, no menu Iniciar e pra abrir junto com o Windows (só no .exe).
app.get('/api/atalhos', (_req, res) => res.json({
  supported: shortcutsSupported(),
  desktop: shortcutExists('desktop'), menu: shortcutExists('menu'), iniciar: shortcutExists('iniciar'),
}));
app.post('/api/atalhos', (req, res) => {
  try { setShortcut(String(req.body?.onde), !!req.body?.ativo); res.json({ ok: true }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// Fecha o app (o .exe não tem janela preta pra fechar).
app.post('/api/sair', (_req, res) => {
  res.json({ ok: true });
  setTimeout(shutdown, 300);
});

// ---------- backup das configurações ----------
// Ações, metas, roletas, TTS, ranking mensal e o @. As mídias ficam em data/midia (copie a pasta).
const BACKUP_FILES = ['config.json', 'acoes.json', 'metas.json', 'roletas.json', 'tts.json', 'mensal.json', 'gifts.json', 'spotify.json', 'membros.json', 'jogos.json', 'videos.json', 'hall.json'];
app.get('/api/backup', (_req, res) => {
  const files = {};
  for (const f of BACKUP_FILES) {
    try { files[f] = JSON.parse(readFileSync(path.join(DATA_DIR, f), 'utf8')); } catch { /* não existe ainda */ }
  }
  res.setHeader('Content-Disposition', `attachment; filename="tiksoda-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ app: 'TikSoda', version: VERSION, savedAt: new Date().toISOString(), files });
});
app.post('/api/backup', express.json({ limit: '50mb' }), (req, res) => {
  const files = req.body?.files;
  if (req.body?.app !== 'TikSoda' || !files || typeof files !== 'object') return res.status(400).json({ error: 'Esse arquivo não é um backup do TikSoda.' });
  const restored = [];
  for (const f of BACKUP_FILES) {
    if (!files[f] || typeof files[f] !== 'object') continue;
    writeFileSync(path.join(DATA_DIR, f), JSON.stringify(files[f], null, 2));
    restored.push(f);
  }
  // Recarrega o que está em memória.
  config = loadConfig();
  actions.store.data = actions.store.load();
  goals.store.data = goals.store.load();
  wheels.store.data = wheels.store.load();
  tts.store.data = { ...tts.store.load() };
  tts.update({});
  spotify.store.data = { ...spotify.store.load() };
  spotify.update({});
  videos.store.data = { ...videos.store.load() };
  videos.update({});
  gifts.reload();
  members.store.data = members.store.load();
  games.reload(); games.changed();
  hall.reload(); broadcast({ kind: 'hall', hall: hall.publicState() });
  monthly.store.data = monthly.store.load();
  monthly.changed = true;
  broadcast({ kind: 'goals', goals: goals.publicList() });
  broadcast({ kind: 'wheels', wheels: wheels.list() });
  res.json({ ok: true, restored });
});

app.post('/api/connect', async (req, res) => {
  const username = String(req.body?.username || '').replace(/^@/, '').trim();
  if (!username) return res.status(400).json({ error: 'Informe o @ da live.' });
  config = saveConfig({ username });
  // Responde logo; o resultado chega pelo WebSocket como 'status'.
  res.json({ ok: true });
  live.connect(username).catch((err) => console.error(err));
});

app.post('/api/disconnect', async (_req, res) => {
  await live.disconnect();
  res.json({ ok: true });
});

app.get('/api/rankings', (_req, res) => res.json(session.rankings()));

app.post('/api/rankings/reset', (_req, res) => {
  session.reset(live.status.roomId || '');
  res.json({ ok: true });
});

// ---------- ranking mensal ----------
// Conta só quando você está conectado na SUA live (o @ salvo em "myUsername").
const isMyLive = () => !!config.myUsername && live.status.state === 'conectado'
  && live.status.username.toLowerCase() === config.myUsername.toLowerCase();

app.get('/api/mensal', (_req, res) => res.json({ ...monthly.rankings(), history: monthly.history(), myUsername: config.myUsername || '' }));

app.post('/api/mensal/reset', (_req, res) => {
  monthly.reset();
  res.json({ ok: true });
});

app.post('/api/mensal/meu-usuario', (req, res) => {
  const myUsername = String(req.body?.username || '').replace(/^@/, '').trim();
  config = saveConfig({ myUsername });
  res.json({ ok: true, myUsername });
});

// ---------- hall da fama ----------
app.post('/api/hall/:lista/zerar', (req, res) => {
  try { hall.reset(req.params.lista); res.json({ ok: true }); } catch (err) { res.status(400).json({ error: err.message }); }
});

// ---------- comentários fixados ----------
// Quem clica é o overlay do chat; todos os chats abertos mostram os mesmos. Clicar de novo solta.
const PIN_MAX = 3;
let pinned = [];
function setPinned(list) { pinned = list; broadcast({ kind: 'pinned', pinned }); }
app.post('/api/chat/fixar', (req, res) => {
  const { id, comment, user } = req.body || {};
  if (!id || !comment || !user) return res.status(400).json({ error: 'Comentário inválido.' });
  const s = (v, max) => String(v ?? '').slice(0, max);
  if (pinned.some((p) => p.id === id)) setPinned(pinned.filter((p) => p.id !== id));
  else setPinned([...pinned, { id: s(id, 80), type: 'chat', comment: s(comment, 500), user: { username: s(user.username, 80), nickname: s(user.nickname, 80), avatar: /^(https:\/\/|\/)/.test(user.avatar || '') ? s(user.avatar, 1000) : '' } }].slice(-PIN_MAX));
  res.json({ ok: true });
});

// ---------- metas de presente ----------
app.get('/api/metas', (_req, res) => res.json(goals.publicList()));
const goalRoute = (fn) => (req, res) => {
  try { res.json(fn(req) ?? { ok: true }); } catch (err) { res.status(400).json({ error: err.message }); }
};
app.post('/api/metas', goalRoute((req) => goals.publicGoal(goals.create(req.body))));
app.put('/api/metas/:id', goalRoute((req) => goals.publicGoal(goals.update(req.params.id, req.body))));
app.delete('/api/metas/:id', goalRoute((req) => { goals.remove(req.params.id); }));
app.post('/api/metas/:id/zerar', goalRoute((req) => goals.publicGoal(goals.reset(req.params.id))));
app.post('/api/metas/:id/ajustar', goalRoute((req) => goals.publicGoal(goals.adjust(req.params.id, req.body?.amount))));

// ---------- presentes, mídia e ações ----------
app.get('/api/gifts', (_req, res) => res.json(gifts.list()));

app.get('/api/gifts/resumo', (_req, res) => res.json(gifts.summary()));

// Baixa a lista oficial de presentes do TikTok. Usa a live conectada,
// ou o @ informado (precisa ser alguém que esteja ao vivo agora).
let importing = null;
async function refreshGifts(username, opts) {
  importing ??= importTikTokGifts(username, opts).finally(() => { importing = null; });
  const { gifts: list, method, region, raw } = await importing;
  try { writeFileSync(path.join(DATA_DIR, 'gifts-raw.json'), JSON.stringify({ savedAt: new Date().toISOString(), method, region, responses: raw })); } catch { /* só diagnóstico */ }
  return { ok: true, method, region, found: list.length, ...gifts.importMany(list, region) };
}
// Uma vez por semana, ao entrar na sua live, atualiza sozinho.
let autoTried = 0;
function autoRefreshGifts() {
  const old = Date.now() - 7 * 24 * 60 * 60_000;
  if (!isMyLive() || (gifts.data.importedAt || 0) > old || Date.now() - autoTried < 60 * 60_000) return;
  autoTried = Date.now();
  refreshGifts(live.status.username, { quiet: true })
    .then((r) => console.log(`Presentes atualizados: ${r.total} ativos, ${r.added} novos, ${r.removed} desativados.`))
    .catch((err) => console.error('Atualização automática dos presentes:', err.message));
}
app.post('/api/gifts/atualizar', async (req, res) => {
  const username = String(req.body?.username || '').trim()
    || (live.status.state === 'conectado' ? live.status.username : '');
  if (!username) return res.json({ needUser: true });
  try {
    res.json(await refreshGifts(username));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/midia', (_req, res) => res.json(media.list()));

app.post('/api/midia', express.raw({ type: () => true, limit: '300mb' }), (req, res) => {
  try {
    const name = decodeURIComponent(String(req.get('x-filename') || ''));
    if (!req.body?.length) throw new Error('Arquivo vazio.');
    res.json(media.save(name, req.body));
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/api/midia/:file', (req, res) => {
  const f = req.params.file;
  const usedBy = actions.list().some((r) => r.media.file === f) ? 'numa ação'
    : goals.list().some((g) => g.media?.file === f) ? 'numa meta'
      : wheels.list().some((w) => w.options.some((o) => o.media?.file === f)) ? 'numa roleta'
        : members.list().some((m) => m.file === f) ? 'num membro' : '';
  if (usedBy) return res.status(400).json({ error: `Essa mídia está sendo usada ${usedBy}. Troque ou apague antes.` });
  try { media.remove(req.params.file); res.json({ ok: true }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/api/acoes', (_req, res) => res.json(actions.list()));

app.post('/api/acoes', (req, res) => {
  try { res.json(actions.create(req.body)); } catch (err) { res.status(400).json({ error: err.message }); }
});

app.put('/api/acoes/:id', (req, res) => {
  try { res.json(actions.update(req.params.id, req.body)); } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/api/acoes/:id', (req, res) => {
  actions.remove(req.params.id);
  res.json({ ok: true });
});

app.post('/api/acoes/:id/testar', (req, res) => {
  const rule = actions.list().find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: 'Regra não encontrada.' });
  const extra = rule.trigger.repeat === 'cortar' ? { cut: true, times: 1 } : {};
  broadcast({ kind: 'play', play: actions.play(rule, null, 'teste', extra) });
  res.json({ ok: true });
});

// Toca uma mídia avulsa da biblioteca (botão de ouvir no painel).
app.post('/api/midia/:file/tocar', (req, res) => {
  if (!media.exists(req.params.file)) return res.status(404).json({ error: 'Arquivo não encontrado.' });
  const fake = { id: 'teste', media: { file: req.params.file, volume: 100 }, name: req.params.file };
  broadcast({ kind: 'play', play: actions.play(fake, null, 'teste') });
  res.json({ ok: true });
});

// ---------- membros ----------
app.get('/api/membros', (_req, res) => res.json(members.list()));
app.post('/api/membros', goalRoute((req) => members.create(req.body)));
app.put('/api/membros/:id', goalRoute((req) => members.update(req.params.id, req.body)));
app.delete('/api/membros/:id', goalRoute((req) => { members.remove(req.params.id); }));
app.post('/api/membros/:id/testar', goalRoute((req) => {
  const m = members.list().find((x) => x.id === req.params.id);
  if (!m) throw new Error('Vínculo não encontrado.');
  broadcast({ kind: 'member', play: members.play(m) });
}));

// ---------- TTS ----------
app.get('/api/tts', (_req, res) => res.json({ config: tts.config, windows: tts.isWindows }));
app.put('/api/tts', (req, res) => {
  try { res.json({ config: tts.update(req.body) }); } catch (err) { res.status(400).json({ error: err.message }); }
});
app.get('/api/tts/vozes', async (_req, res) => {
  try { res.json(await tts.voices()); } catch (err) { res.status(500).json({ error: `Não consegui listar as vozes do Windows: ${err.message}` }); }
});
app.post('/api/tts/testar', (req, res) => {
  const text = String(req.body?.text || '').trim() || 'Olá! Este é um teste da voz do TikSoda.';
  res.json(tts.say(text, null));
});
app.post('/api/tts/:acao(pular|limpar)', (req, res) => {
  broadcast({ kind: 'tts-control', action: req.params.acao });
  res.json({ ok: true });
});

// ---------- roletas ----------
const wheelPublic = (w) => ({ ...w, history: wheels.recent(w.id) });
app.get('/api/roletas', (_req, res) => res.json(wheels.list().map(wheelPublic)));
app.post('/api/roletas', goalRoute((req) => wheels.create(req.body)));
app.put('/api/roletas/:id', goalRoute((req) => wheels.update(req.params.id, req.body)));
app.delete('/api/roletas/:id', goalRoute((req) => { wheels.remove(req.params.id); }));
app.post('/api/roletas/:id/girar', goalRoute((req) => {
  const spin = wheels.spin(req.params.id, null, 'painel');
  if (!spin) throw new Error('Fila cheia: espere os giros acabarem.');
  return spin;
}));

// ---------- Spotify (aba Música) ----------
app.get('/api/spotify', (_req, res) => res.json({ config: spotify.config, redirectUri: spotify.redirectUri, history: spotify.history, ...spotify.publicState() }));
app.put('/api/spotify', (req, res) => {
  const { clientId, ...rest } = req.body || {};
  try { res.json({ config: spotify.update(rest) }); } catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/spotify/client', (req, res) => res.json({ clientId: spotify.setClientId(req.body?.clientId) }));
app.get('/api/spotify/login', (_req, res) => {
  try { res.redirect(spotify.authUrl()); } catch (err) { res.status(400).send(err.message); }
});
app.get('/api/spotify/callback', async (req, res) => {
  const back = `http://localhost:${PORT}/painel/musica.html`;
  const page = (ok, msg) => res.send(`<!doctype html><meta charset="utf-8"><title>TikSoda · Spotify</title>
<body style="font:16px system-ui;background:#0f0f17;color:#eee;display:grid;place-items:center;height:100vh;margin:0;text-align:center">
<div><h2>${ok ? '✅ Spotify conectado!' : '❌ Não deu certo'}</h2><p>${msg}</p><p><a style="color:#ff4f8b" href="${back}">Voltar ao painel</a></p></div>
${ok ? `<script>setTimeout(()=>location.href=${JSON.stringify(back)},1500)</script>` : ''}</body>`);
  if (req.query.error) return page(false, req.query.error === 'access_denied' ? 'Você cancelou o login.' : String(req.query.error).replace(/[<>&"]/g, ''));
  try { await spotify.callback(String(req.query.code || ''), String(req.query.state || '')); page(true, 'Voltando pro painel…'); }
  catch (err) { page(false, String(err.message).replace(/[<>&"]/g, '')); }
});
app.post('/api/spotify/sair', (_req, res) => { spotify.logout(); res.json({ ok: true }); });
app.post('/api/spotify/pedir', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Digite o nome de uma música.' });
  if (!spotify.connected) return res.status(400).json({ error: 'Conecte o Spotify primeiro.' });
  res.json(await spotify.request(text));
});
app.post('/api/spotify/limpar-pedidos', (_req, res) => { spotify.clearRequests(); res.json({ ok: true }); });
app.post('/api/spotify/fila/:uid/:acao(furar|proteger|remover)', (req, res) => {
  try { spotify.edit(req.params.uid, req.params.acao); res.json({ ok: true }); } catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/spotify/:acao(tocar|pausar|proxima|anterior)', async (req, res) => {
  try { await spotify.control(req.params.acao); res.json({ ok: true }); } catch (err) { res.status(400).json({ error: err.message }); }
});

// ---------- Vídeos do YouTube ----------
app.get('/api/videos', (_req, res) => res.json({ config: videos.config, history: videos.history, ...videos.publicState() }));
app.put('/api/videos', goalRoute((req) => ({ config: videos.update(req.body || {}) })));
const videoRoute = (fn) => async (req, res) => {
  try { res.json((await fn(req)) ?? { ok: true }); } catch (err) { res.status(400).json({ error: err.message }); }
};
app.post('/api/videos/chave', videoRoute((req) => videos.setKey(req.body?.key)));
app.post('/api/videos/adicionar', videoRoute((req) => videos.add(String(req.body?.text || '').trim())));
app.post('/api/videos/limpar', videoRoute(() => videos.clear()));
app.post('/api/videos/player', videoRoute((req) => { videos.report(req.body); })); // o overlay avisando onde está
app.post('/api/videos/:acao(tocar|pausar|pular)', videoRoute((req) => { videos.control(req.params.acao); }));
app.post('/api/videos/pedido/:uid/aceitar', videoRoute((req) => videos.approve(req.params.uid, String(req.body?.link || '').trim())));
app.post('/api/videos/pedido/:uid/remover', videoRoute((req) => { videos.remove(req.params.uid); }));
app.post('/api/videos/pedido/:uid/furar', videoRoute((req) => { videos.promote(req.params.uid); }));

// O Spotify para enquanto o vídeo toca e volta quando os vídeos acabam (só se foi o vídeo que parou).
let musicPaused = false;
videos.on('playing', () => {
  if (musicPaused || !videos.config.pauseMusic || !spotify.connected || !spotify.now?.isPlaying) return;
  musicPaused = true;
  spotify.control('pausar').catch((err) => { musicPaused = false; console.error('Pausar a música:', err.message); });
});
videos.on('free', () => {
  if (!musicPaused) return;
  musicPaused = false;
  spotify.control('tocar').catch((err) => console.error('Voltar a música:', err.message));
});

// ---------- Leilão ----------
const auctionRoute = (fn) => (req, res) => {
  try { fn(req); res.json(auction.publicState()); } catch (err) { res.status(400).json({ error: err.message }); }
};
app.get('/api/leilao', auctionRoute(() => {}));
app.put('/api/leilao', auctionRoute((req) => auction.configure(req.body || {})));
app.post('/api/leilao/iniciar', auctionRoute((req) => auction.start(req.body || {})));
app.post('/api/leilao/encerrar', auctionRoute(() => auction.end()));
app.post('/api/leilao/limpar', auctionRoute(() => auction.clear()));
// Lance de mentira: entra só no leilão, não mexe em ranking, metas nem fila.
app.post('/api/leilao/teste', auctionRoute(() => auction.handle({ ...simulate('gift'), totalCoins: 1 + Math.floor(Math.random() * 100) })));

// Mostra a comemoração do overlay Especial (e toca o som) sem mexer na fila.
app.post('/api/spotify/testar-especial', (_req, res) => {
  const { user } = simulate('chat');
  broadcast({ kind: 'music-boost', boost: { kind: 'protegida', user, track: { name: 'Música de teste', artists: 'TikSoda' }, seconds: spotify.config.superSeconds, test: true } });
  res.json({ ok: true });
});

// ---------- Jogos (Minecraft) ----------
app.get('/api/jogos', (_req, res) => res.json(games.publicState()));
app.get('/api/jogos/lista', (_req, res) => {
  const l = games.lists.data;
  const full = l.mobs.length > 0;
  res.json({ ...(full ? l : BASIC), full });
});
app.put('/api/jogos/config', goalRoute((req) => games.configure(req.body || {})));
app.post('/api/jogos/modo', goalRoute((req) => games.setMode(req.body?.modo)));
app.post('/api/jogos/limpar-monstros', goalRoute(() => games.clearMobs()));
app.post('/api/jogos/apagar-foto', goalRoute(() => games.erasePhoto()));
app.post('/api/jogos/limpar-fila', goalRoute(() => games.clearQueue()));
app.post('/api/jogos/acoes', goalRoute((req) => games.create(req.body)));
app.put('/api/jogos/acoes/:id', goalRoute((req) => games.update(req.params.id, req.body)));
app.delete('/api/jogos/acoes/:id', goalRoute((req) => { games.remove(req.params.id); }));
app.post('/api/jogos/acoes/:id/testar', goalRoute((req) => { games.test(req.params.id, simulate('chat').user); }));
// O mod que vai na pasta "mods" do Minecraft.
app.get('/mod/:file', (req, res) => {
  if (!/^tiksoda-[\w.-]+\.jar$/.test(req.params.file)) return res.status(404).end();
  res.download(path.join(ROOT, 'public/mod', req.params.file), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});

// ---------- testes ----------
// Chat falso contínuo, só no overlay do chat.
app.post('/api/chat-falso', (req, res) => {
  if (!req.body?.ligado) chatTest.stop();
  else if (live.status.state === 'conectado') return res.status(400).json({ error: 'Você está conectado numa live: o chat de verdade já aparece no overlay.' });
  else chatTest.start();
  res.json({ on: chatTest.running });
});
app.post('/api/test/combo', (_req, res) => {
  simulateCombo(publish);
  res.json({ ok: true });
});

app.post('/api/test/:type', (req, res) => {
  try {
    publish(simulate(req.params.type, req.body || {}));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- WebSocket para painel e overlays ----------
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true }); // painel e overlays
const gameWss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 }); // o mod do jogo
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  const where = req.url.split('?')[0];
  // Navegador sempre manda "Origin"; o mod, não. Assim nenhum site se passa pelo jogo.
  const to = where === '/ws' ? wss : where === '/jogo' && !req.headers.origin ? gameWss : null;
  if (!to) return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  to.handleUpgrade(req, socket, head, (ws) => to.emit('connection', ws, req));
});
gameWss.on('connection', (ws) => games.attach(ws));

function broadcast(msg) {
  const text = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(text);
  }
}

function publish(event) {
  // Atualiza rankings; follow repetido da mesma pessoa não vira alerta de novo.
  const likesBefore = session.data.totals.likes;
  gifts.learn(event);
  gifts.complete(event);
  if (!session.record(event)) return;
  goals.handle(event);
  tts.handle(event, coinsOf);
  wheels.handle(event, coinsOf);
  // Com vídeo na tela, o !pular é do vídeo, não da música.
  if (!videos.handle(event, coinsOf)) spotify.handle(event, coinsOf);
  auction.handle(event);
  if (isMyLive() && !event.simulated) { monthly.record(event); hall.record(event); }
  for (const play of actions.match(event, likesBefore, session.data.totals.likes)) {
    broadcast({ kind: 'play', play });
  }
  games.handle(event, likesBefore, session.data.totals.likes);
  games.say(event);
  for (const play of members.handle(event)) broadcast({ kind: 'member', play });
  // Durante um combo o presente chega várias vezes; guarda só o final no histórico.
  if (!event.streaking && event.type !== 'like' && event.type !== 'member') {
    recent.push(event);
    // Chat cheio não pode apagar os presentes, follows e shares do histórico.
    if (recent.length > RECENT_MAX) {
      const chats = recent.filter((e) => e.type === 'chat').length;
      recent.splice(chats > RECENT_MAX / 2 ? recent.findIndex((e) => e.type === 'chat') : 0, 1);
    }
  }
  broadcast({ kind: 'event', event });
}

wss.on('connection', (socket, req) => {
  // O overlay de vídeo se identifica: sem ele aberto a fila espera.
  if (req.url.includes('papel=video')) {
    socket.isPlayer = true;
    const count = () => videos.setPlayers([...wss.clients].filter((c) => c.isPlayer && c.readyState === 1).length);
    socket.on('close', count);
    count();
  }
  socket.send(JSON.stringify({
    kind: 'hello', status: live.status, recent,
    rankings: session.rankings(), monthly: monthly.rankings(), goals: goals.publicList(), wheels: wheels.list(), music: spotify.publicState(), videos: videos.publicState(), hall: hall.publicState(), pinned, auction: auction.publicState(), chatTest: chatTest.running, games: games.publicState(),
  }));
});

live.on('event', publish);
let lastLive = 0; // última vez conectado: queda rápida no meio da live não fecha o app
live.on('status', (status) => {
  // Pico de espectadores da live.
  const t = session.data.totals;
  if (status.state === 'conectado' && (status.viewers || 0) > (t.peakViewers || 0)) { t.peakViewers = status.viewers; session.touch(); }
  if (status.state === 'conectado') {
    chatTest.stop();
    lastLive = Date.now();
    const newLive = status.roomId && session.data.roomId !== status.roomId;
    session.ensureRoom(status.roomId);
    if (newLive) { goals.resetForNewLive(); spotify.resetForNewLive(); videos.resetForNewLive(); setPinned([]); }
    // Primeira conexão bem-sucedida: assume que é a sua live (dá pra trocar no painel).
    if (!config.myUsername) config = saveConfig({ myUsername: status.username });
    autoRefreshGifts();
  }
  broadcast({ kind: 'status', status });
});
session.on('rankings', (rankings) => broadcast({ kind: 'rankings', rankings }));
monthly.on('rankings', (rankings) => broadcast({ kind: 'monthly', rankings }));
hall.on('change', (h) => broadcast({ kind: 'hall', hall: h }));
goals.on('change', () => broadcast({ kind: 'goals', goals: goals.publicList() }));
tts.on('speak', (item) => broadcast({ kind: 'tts', item }));
tts.on('log', (log) => broadcast({ kind: 'tts-log', log: { ...log, at: Date.now() } }));
chatTest.on('state', (on) => broadcast({ kind: 'chat-test', on }));
chatTest.on('event', (event) => { gifts.complete(event); broadcast({ kind: 'chat-test', on: true, event }); });
games.on('state', (state) => broadcast({ kind: 'games', games: state }));
games.on('done', (done) => broadcast({ kind: 'game-done', done }));
games.on('lists', () => broadcast({ kind: 'game-lists' }));
auction.on('state', (state) => broadcast({ kind: 'auction', auction: state }));
auction.on('bid', (bid) => broadcast({ kind: 'auction-bid', bid }));
videos.on('state', (state) => broadcast({ kind: 'videos', videos: state }));
for (const name of ['request', 'approved', 'vote', 'boost', 'log']) videos.on(name, (data) => broadcast({ kind: `video-${name}`, data }));
spotify.on('state', (music) => broadcast({ kind: 'music', music }));
spotify.on('request', (request) => broadcast({ kind: 'music-request', request }));
spotify.on('vote', (vote) => broadcast({ kind: 'music-vote', vote }));
spotify.on('boost', (boost) => broadcast({ kind: 'music-boost', boost }));
spotify.on('log', (log) => broadcast({ kind: 'music-log', log }));
wheels.on('change', (list) => broadcast({ kind: 'wheels', wheels: list }));
wheels.on('spin', (spin, option, w) => {
  broadcast({ kind: 'wheel-spin', spin });
  if (option.media) {
    // Toca a mídia da opção quando a roleta parar.
    const fake = { id: `roleta-${w.id}`, media: option.media, name: `${w.name || 'Roleta'}: ${option.label}` };
    setTimeout(() => broadcast({ kind: 'play', play: actions.play(fake, spin.user, `roleta: ${option.label}`) }), Math.max(0, spin.startAt + spin.spinMs - Date.now()));
  }
});
goals.on('complete', (g) => {
  broadcast({ kind: 'goal-complete', goal: goals.publicGoal(g) });
  if (g.media) {
    const fake = { id: `meta-${g.id}`, media: g.media, name: g.name || `Meta ${g.giftName}` };
    broadcast({ kind: 'play', play: actions.play(fake, null, 'meta batida') });
  }
});

function shutdown() {
  session.flush(); monthly.flush(); hall.flush(); spotify.flush(); videos.flush();
  try { goals.store.save(); } catch { /* sem disco */ }
  live.disconnect().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log(`  TikSoda ${VERSION} rodando!`);
  console.log(`  Painel: ${PANEL_URL}`);
  console.log(`  Dados: ${DATA_DIR}`);
  console.log('  Deixe esta janela aberta durante a live.');
  console.log('');
  if (OPEN_PANEL) openPanel(PANEL_URL);
  // Fechou o painel e nenhum overlay está em uso: o app fecha sozinho depois de 1 minuto.
  const graceMs = Number(process.env.TIKSODA_FECHAR_MS) || (PACKAGED ? 60_000 : 0);
  if (graceMs) {
    idle = watchIdle({
      graceMs,
      firstMs: Number(process.env.TIKSODA_FECHAR_MS) || undefined,
      inUse: () => {
        if (live.status.state === 'conectado') lastLive = Date.now();
        return !publicConfig().autoClose || auction.run.phase !== 'parado' || wss.clients.size > 0 || Date.now() - lastLive < 5 * 60_000;
      },
      onIdle: () => { console.log('Sem painel, overlay nem live: fechando.'); shutdown(); },
    });
  }
  // Conecta sozinho no @ salvo.
  const cfg = publicConfig();
  if (cfg.autoConnect && cfg.username) live.connect(cfg.username).catch((err) => console.error(err));
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    // Dois abertos quase juntos: o outro ganhou a porta, então só mostra o painel dele.
    console.error(`A porta ${PORT} já está em uso.`);
    if (OPEN_PANEL) openPanel(PANEL_URL);
    setTimeout(() => process.exit(1), 1500);
    return;
  }
  console.error(err);
  process.exit(1);
});
