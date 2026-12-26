import { connectLive, escapeHtml } from '/shared/live-client.js';
import { createGiftPicker } from './gift-picker.js';
import { themeSelect, withTheme, previewOf, overlayBase } from './temas.js';

const $ = (id) => document.getElementById(id);
const api = async (url, body, method = 'POST') => {
  const res = await fetch(url, body === undefined && method === 'POST' ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
  return data;
};
const tentar = async (fn) => { try { return await fn(); } catch (err) { toast(err.message, 'err'); return null; } };
const nome = (u) => u?.nickname || u?.username || 'Alguém';
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------- configuração ----------
const WHO = [['todos', 'Todo mundo'], ['seguidor', 'Seguidores'], ['amigo', 'Amigos (seguem um ao outro)'], ['fa', 'Fã-clube (Heart Me)'], ['assinante', 'Assinantes'], ['moderador', 'Moderadores'], ['presente', 'Quem mandou presente nesta live']];
$('who').innerHTML = WHO.map(([v, l]) => `<label><input type="checkbox" value="${v}"> ${l}</label>`).join('');
const whoInputs = [...$('who').querySelectorAll('input')];
// "Todo mundo" e os grupos não fazem sentido juntos: marcar um desmarca o outro.
$('who').addEventListener('change', (e) => {
  if (e.target.value === 'todos' && e.target.checked) whoInputs.forEach((i) => { i.checked = i.value === 'todos'; });
  else if (e.target.checked) whoInputs[0].checked = false;
  if (!whoInputs.some((i) => i.checked)) whoInputs[0].checked = true;
  sync();
});

const picker = createGiftPicker({
  search: $('prio-search'), grid: $('prio-grid'), empty: $('prio-empty'), chosenLabel: $('prio-chosen'),
  onChange: () => { $('prio-pick').open = false; save('Presente salvo.'); },
});
$('prio-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });

const TEXTO = { command: 'command', 'blocked-words': 'blockedWords', 'ignored-users': 'ignoredUsers', 'skip-command': 'skipCommand' };
const NUMERO = { 'min-coins': 'minCoins', 'max-seconds': 'maxSeconds', cooldown: 'cooldown', 'max-per-user': 'maxPerUser', 'max-queue': 'maxQueue', volume: 'volume', 'skip-votes': 'skipVotes' };
const MARCA = { enabled: 'enabled', 'pause-music': 'pauseMusic', 'prio-enabled': 'prioEnabled', 'skip-enabled': 'skipEnabled', 'mods-skip': 'modsSkip' };

function sync() {
  $('volume-val').textContent = `${$('volume').value}%`;
  $('min-row').hidden = !whoInputs.find((i) => i.value === 'presente').checked;
}
function fill(c) {
  for (const [id, k] of Object.entries({ ...TEXTO, ...NUMERO })) $(id).value = c[k];
  for (const [id, k] of Object.entries(MARCA)) $(id).checked = c[k];
  whoInputs.forEach((i) => { i.checked = c.who.includes(i.value); });
  picker.value = c.prioGift;
  sync();
}
function collect() {
  const c = { who: whoInputs.filter((i) => i.checked).map((i) => i.value), prioGift: picker.value };
  for (const [id, k] of Object.entries(TEXTO)) c[k] = $(id).value;
  for (const [id, k] of Object.entries(NUMERO)) c[k] = Number($(id).value);
  for (const [id, k] of Object.entries(MARCA)) c[k] = $(id).checked;
  return c;
}
async function save(msg = 'Salvo.') {
  await tentar(async () => {
    fill((await api('/api/videos', collect(), 'PUT')).config);
    $('form-msg').className = 'msg ok'; $('form-msg').textContent = msg;
    toast(msg);
  });
}
$('form').addEventListener('input', sync);
$('form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
$('enabled').addEventListener('change', () => save($('enabled').checked ? 'Pedidos ligados.' : 'Pedidos desligados.'));

$('key-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!$('key').value.trim()) return;
  tentar(async () => { await api('/api/videos/chave', { key: $('key').value }); $('key').value = ''; $('key-box').open = false; toast('Chave salva. A busca pelo nome está ligada.'); });
});
$('key-off').addEventListener('click', async () => {
  if (await ask('Apagar a chave? Os pedidos por nome voltam a chegar sem o vídeo.', { ok: 'Apagar', danger: true })) tentar(() => api('/api/videos/chave', { key: '' }));
});

// ---------- pedidos, fila e tela ----------
const imagem = (v, q) => {
  const url = v ? `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}` : `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
  return `<a class="vd-img" href="${url}" target="_blank" rel="noopener" title="${v ? 'Ver no YouTube' : 'Procurar no YouTube'}" ${v ? `style="background-image:url('${escapeHtml(v.image)}')"` : ''}>${v ? '' : '🔎'}</a>`;
};
const linha = (p, botoes) => `<li class="nv${p.level || 0}" data-uid="${escapeHtml(p.uid)}">${imagem(p.video, p.query)}
  <div class="vd-info"><b>${escapeHtml(p.video?.title || p.query)}</b>${p.video ? `<span>${escapeHtml(p.video.author)}${p.video.length ? ` · ${fmt(p.video.length)}` : ''}</span>` : ''}<small>${p.level ? '⭐ ' : ''}${p.user ? escapeHtml(nome(p.user)) : 'Painel'}</small></div>
  <div class="vd-btns">${botoes}</div></li>`;

let state = null;
const antes = {};
// Só redesenha a lista que mudou, pra não apagar um link que está sendo colado.
function lista(id, itens, html, vazio) {
  const chave = JSON.stringify(itens);
  if (antes[id] === chave) return;
  antes[id] = chave;
  const digitado = new Map([...$(id).querySelectorAll('li input')].map((i) => [i.closest('li').dataset.uid, [i.value, i === document.activeElement]]));
  $(id).innerHTML = itens.length ? itens.map(html).join('') : `<li class="empty-msg">${vazio}</li>`;
  for (const i of $(id).querySelectorAll('li input')) {
    const [valor, foco] = digitado.get(i.closest('li').dataset.uid) || [];
    if (valor) i.value = valor;
    if (foco) i.focus();
  }
}

function render(v) {
  if (!v) return;
  state = v;
  lista('requests', v.requests, (p) => linha(p, `${p.video ? '' : `<a class="button secondary small" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(p.query)}">Procurar</a><input placeholder="Colar o link do vídeo" maxlength="300">`}<button type="button" data-acao="aceitar">✓ Aceitar</button><button type="button" class="secondary" data-acao="remover">✕ Recusar</button>`), 'Nenhum pedido esperando.');
  lista('queue', v.queue, (p) => linha(p, `${p.level ? '' : '<button type="button" class="secondary small" data-acao="furar" title="Passar na frente">⭐</button>'}<button type="button" class="secondary small" data-acao="remover" title="Tirar da fila">✖</button>`), 'Fila vazia.');

  const n = v.now;
  $('now-img').style.backgroundImage = n ? `url("${n.video.image}")` : '';
  $('now-title').textContent = n ? n.video.title : 'Nenhum vídeo';
  $('now-author').textContent = n?.video.author || '';
  $('now-user').textContent = n?.user ? `🎬 pedido por ${nome(n.user)}` : '';
  $('now-info').textContent = !n ? '' : n.paused ? 'Pausado' : n.state !== 'tocando' ? 'Carregando…' : v.votes.count ? `Votos pra tirar: ${v.votes.count}/${v.votes.needed}` : 'Tocando';
  $('pause').textContent = n?.paused ? '▶' : '⏸';
  $('pause').title = n?.paused ? 'Tocar' : 'Pausar';
  $('pause').disabled = $('skip').disabled = !n;
  const w = !v.overlay && (n || v.queue.length) ? 'Tem vídeo na fila, mas o overlay de vídeo não está aberto no seu programa de live.'
    : n?.muted ? 'O vídeo está sem som: clique em "ligar o som" no overlay.' : v.error;
  $('warn').hidden = !w;
  $('warn').textContent = w ? `⚠ ${w}` : '';
  $('key-tag').textContent = v.hasKey ? 'ligada' : 'desligada';
  $('key-off').hidden = !v.hasKey;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-acao]');
  if (!b) return;
  const li = b.closest('li');
  b.disabled = true;
  await tentar(() => api(`/api/videos/pedido/${li.dataset.uid}/${b.dataset.acao}`, { link: li.querySelector('input')?.value || '' }));
  b.disabled = false;
});
$('requests').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.target.closest('li').querySelector('[data-acao="aceitar"]').click(); });
$('pause').addEventListener('click', () => tentar(() => api(`/api/videos/${state?.now?.paused ? 'tocar' : 'pausar'}`)));
$('skip').addEventListener('click', () => tentar(() => api('/api/videos/pular')));
$('clear').addEventListener('click', async () => {
  if (await ask('Tirar todos os pedidos e a fila? O vídeo que está na tela continua.', { ok: 'Limpar', danger: true })) tentar(() => api('/api/videos/limpar'));
});
$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  tentar(async () => { const v = await api('/api/videos/adicionar', { text: $('add-text').value }); $('add-text').value = ''; toast(`Na fila: ${v.title}`); });
});

// ---------- link, histórico e carregar ----------
let base = '';
function setLink(theme) { const link = withTheme(base, theme); $('link').value = link; $('preview').src = previewOf(link); }
$('theme-slot').innerHTML = themeSelect('');
$('theme-slot').addEventListener('change', (e) => setLink(e.target.value));
document.querySelector('[data-copy]').addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText($('link').value); } catch { $('link').select(); document.execCommand('copy'); }
  e.target.textContent = 'Copiado!'; setTimeout(() => { e.target.textContent = 'Copiar'; }, 1500);
});

function addLog(l) {
  $('log').querySelector('.empty-msg')?.remove();
  const li = document.createElement('li');
  li.className = l.ok ? '' : 'skip';
  const time = new Date(l.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  li.innerHTML = `<time>${time}</time>${l.boost ? '🎁' : l.ok ? '🎬' : '🚫'} <b>${l.user ? escapeHtml(nome(l.user)) : 'Painel'}</b>${l.boost ? '' : `: ${escapeHtml(l.video?.title || l.query)}`} <span class="why">(${escapeHtml(l.reason)})</span>`;
  $('log').prepend(li);
  while ($('log').children.length > 60) $('log').lastChild.remove();
}

base = `${overlayBase((await api('/api/status', undefined, 'GET')).port)}/overlay/video`;
setLink('');
const data = await api('/api/videos', undefined, 'GET');
fill(data.config);
render(data);
data.history.forEach(addLog);
api('/api/gifts', undefined, 'GET').then((g) => picker.setGifts(g)).catch(() => {});
connectLive({ onHello: ({ videos }) => render(videos), onVideos: render, onVideo: (tipo, d) => { if (tipo === 'log') addLog(d); } });
