import { connectLive, escapeHtml, formatNumber } from '/shared/live-client.js';
import { themeSelect, withTheme, previewOf, overlayBase } from './temas.js';

const $ = (id) => document.getElementById(id);
const api = async (url, method = 'GET', body) => {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
  return data;
};
const run = async (fn, ok) => { try { await fn(); if (ok) toast(ok); return true; } catch (err) { toast(err.message, 'err'); return false; } };
const ICON = { mob: '🧟', item: '📦', efeito: '🧪', tnt: '🧨', raio: '⚡', fogos: '🎆', cura: '💖', tempo: '🌙', comando: '⌨️' };
const WHEN = { likes: '❤️', follow: '💗', share: '🔁', chat: '💬', coins: '🪙' };
const WHY = { mundo: 'Entre num mundo', morto: 'Esperando você renascer', pausa: 'Jogo pausado', espectador: 'Saia do modo espectador' };
const KIND = { mob: 'mobs', item: 'items', efeito: 'effects' };

let gifts = [], lists = { mobs: [], items: [], effects: [] }, st = null, chosen = null, editing = '';
let byName = new Map();

// ---------- estado ----------
function render(s) {
  if (!s) return;
  const rulesChanged = JSON.stringify(st?.rules) !== JSON.stringify(s.rules);
  const configChanged = JSON.stringify(st?.config) !== JSON.stringify(s.config);
  st = s;
  const g = s.game;
  const ready = s.connected && g?.ready && s.mode === 'ligado';
  $('dot').style.cssText = ready ? '' : `background:${s.connected ? '#ffc93c' : '#666'};box-shadow:none`;
  $('state').textContent = s.connected ? `Conectado${g?.player ? ` · ${g.player}` : ''}` : 'Minecraft desconectado';
  $('acc-plan').textContent = !s.connected ? '' : s.mode === 'parado' ? 'Ações paradas' : s.mode === 'pausado' ? 'Ações pausadas'
    : !g?.ready ? WHY[g?.why] || 'Conectando…'
      : g.peaceful ? '⚠️ Mundo no Pacífico: monstros não aparecem' : `${g.mobs} de ${s.config.maxMobs} monstros da live`;
  $('toggle').textContent = s.mode === 'ligado' ? '⏸ Pausar' : '▶ Continuar';
  $('toggle').className = s.mode === 'ligado' ? 'secondary' : '';
  $('stop').disabled = s.mode === 'parado';
  $('clear-mobs').disabled = !g?.mobs;
  $('clear-queue').disabled = !s.queued;
  $('queued').textContent = s.queued;
  const who = (u) => escapeHtml(u.nickname || u.username || 'Alguém');
  $('queue').innerHTML = s.queue.map((q) => `<li><b>${who(q.user)}</b> ${escapeHtml(q.reason)} → ${escapeHtml(q.label)}</li>`).join('') || '<li class="empty-msg">Vazia.</li>';
  $('log').innerHTML = s.log.map((l) => `<li><time>${new Date(l.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time><b>${who(l.user)}</b> ${escapeHtml(l.reason)} → ${l.ok ? '' : '⚠️ '}${escapeHtml(l.what)}</li>`).join('') || '<li class="empty-msg">Nada ainda.</li>';
  if (rulesChanged) renderRules();
  if (configChanged && !$('config').contains(document.activeElement)) {
    for (const k of ['interval', 'maxMobs', 'life', 'show']) $(k).value = s.config[k];
    $('protect').checked = s.config.protect;
  }
}

const when = (t) => ({
  gift: () => escapeHtml(t.giftName), coins: () => `Presente de ${formatNumber(t.min)}+ moedas`, likes: () => `A cada ${formatNumber(t.amount)} likes`,
  follow: () => 'Seguiu', share: () => 'Compartilhou', chat: () => `“${escapeHtml(t.word)}” no chat`,
}[t.type]());
const picture = (t) => {
  const g = t.type === 'gift' && gifts.find((x) => (t.giftId ? x.id === t.giftId : x.name === t.giftName));
  return g?.image ? `<img src="${escapeHtml(g.image)}" alt="">` : `<span class="icon">${WHEN[t.type] || '🎁'}</span>`;
};
function renderRules() {
  $('rules').innerHTML = (st?.rules || []).map((r) => `<li class="${r.enabled ? '' : 'off'}" data-id="${escapeHtml(r.id)}">
    <label class="switch"><input type="checkbox" data-on ${r.enabled ? 'checked' : ''} aria-label="Ligada"><span></span></label>
    ${picture(r.trigger)}
    <div class="desc"><b>${when(r.trigger)}</b><small>${ICON[r.action.type]} ${escapeHtml(r.action.type === 'comando' && !r.name ? `/${r.action.command}` : r.label)}</small></div>
    <button class="secondary small" data-test>Testar</button>
    <button class="secondary small" data-edit>Editar</button>
    <button class="secondary small" data-del>Apagar</button></li>`).join('') || '<li class="empty-msg">Nenhuma ação ainda.</li>';
}
$('rules').addEventListener('click', async (e) => {
  const li = e.target.closest('[data-id]');
  const r = li && st.rules.find((x) => x.id === li.dataset.id);
  if (!r) return;
  const url = `/api/jogos/acoes/${r.id}`;
  if (e.target.matches('[data-on]')) run(() => api(url, 'PUT', { enabled: e.target.checked }));
  else if (e.target.matches('[data-test]')) run(() => api(`${url}/testar`, 'POST'));
  else if (e.target.matches('[data-edit]')) edit(r);
  else if (e.target.matches('[data-del]') && await ask('Apagar esta ação?', { ok: 'Apagar', danger: true })) { if (editing === r.id) reset(); run(() => api(url, 'DELETE')); }
});

// ---------- controles ----------
const mode = (modo) => run(() => api('/api/jogos/modo', 'POST', { modo }));
$('toggle').addEventListener('click', () => mode(st.mode === 'ligado' ? 'pausado' : 'ligado'));
$('stop').addEventListener('click', () => mode('parado'));
$('clear-mobs').addEventListener('click', () => run(() => api('/api/jogos/limpar-monstros', 'POST')));
$('clear-queue').addEventListener('click', () => run(() => api('/api/jogos/limpar-fila', 'POST')));
$('config').addEventListener('submit', (e) => e.preventDefault());
$('config').addEventListener('change', () => run(() => api('/api/jogos/config', 'PUT', {
  interval: $('interval').value, maxMobs: $('maxMobs').value, life: $('life').value, protect: $('protect').checked, show: $('show').value,
}), 'Salvo.'));

// ---------- presente ----------
function renderGifts() {
  const q = $('gift-search').value.trim().toLowerCase();
  $('gift-grid').innerHTML = gifts.filter((g) => !g.off && (!q || g.name.toLowerCase().includes(q))).map((g) => `<button type="button" class="gift ${chosen?.giftId === g.id ? 'sel' : ''}" data-gift="${escapeHtml(g.id)}">
    ${g.image ? `<img src="${escapeHtml(g.image)}" alt="" loading="lazy">` : '<span class="ph">🎁</span>'}<span>${escapeHtml(g.name)}</span><small>🪙 ${formatNumber(g.coins || 0)}</small></button>`).join('');
}
function showChosen() {
  const g = chosen && gifts.find((x) => x.id === chosen.giftId);
  $('gift-chosen').innerHTML = chosen ? `${g?.image ? `<img src="${escapeHtml(g.image)}" alt="">` : '🎁'} ${escapeHtml(chosen.giftName)}` : 'Escolher presente';
}
$('gift-search').addEventListener('input', renderGifts);
$('gift-grid').addEventListener('click', (e) => {
  const g = gifts.find((x) => x.id === e.target.closest('[data-gift]')?.dataset.gift);
  if (!g) return;
  chosen = { giftId: g.id, giftName: g.name };
  $('pick').open = false; showChosen(); renderGifts();
});

// ---------- formulário ----------
// Itens de outros mods levam o nome do mod junto; nomes repetidos levam o id.
function nameOf([id, name]) { const mod = id.split(':')[0]; return mod === 'minecraft' ? name : `${name} (${mod})`; }
function loadThings() {
  const kind = KIND[$('action').value];
  byName = new Map();
  for (const x of lists[kind] || []) { let n = nameOf(x); if (byName.has(n.toLowerCase())) n = `${n} [${x[0]}]`; byName.set(n.toLowerCase(), { id: x[0], name: x[1], shown: n }); }
  $('things').innerHTML = [...byName.values()].map((x) => `<option value="${escapeHtml(x.shown)}"></option>`).join('');
  $('thing').placeholder = { mob: 'Buscar monstro ou animal…', item: 'Buscar item…', efeito: 'Buscar efeito…' }[$('action').value] || '';
}
function sync() {
  document.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes($('trigger').value); });
  document.querySelectorAll('[data-act]').forEach((el) => { el.hidden = !el.dataset.act.split(' ').includes($('action').value); });
}
$('trigger').addEventListener('change', sync);
$('action').addEventListener('change', () => { $('thing').value = ''; loadThings(); sync(); });

function reset() {
  editing = ''; chosen = null;
  $('form').reset(); $('form-title').firstChild.textContent = 'Nova ação'; $('save').textContent = 'Salvar'; $('cancel').hidden = true;
  $('pick').open = false; showChosen(); renderGifts(); loadThings(); sync();
}
$('cancel').addEventListener('click', reset);

function edit(r) {
  reset(); editing = r.id;
  const { trigger: t, action: a } = r;
  $('trigger').value = t.type; $('action').value = a.type; loadThings(); sync();
  if (t.type === 'gift') { chosen = { giftId: t.giftId, giftName: t.giftName }; showChosen(); renderGifts(); }
  if (t.min) $('coins').value = t.min;
  if (t.amount) $('likes').value = t.amount;
  if (t.word) $('word').value = t.word;
  $('each').checked = t.each !== false;
  if (a.id) $('thing').value = [...byName.values()].find((x) => x.id === a.id)?.shown || a.id;
  if (a.count) $('count').value = a.count;
  if (a.seconds) { $('seconds').value = a.seconds; $('level').value = a.level; }
  if (a.value) $('time').value = a.value;
  if (a.command) $('command').value = a.command;
  $('name').value = r.name;
  $('form-title').firstChild.textContent = 'Editar ação'; $('cancel').hidden = false;
  $('form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const typed = $('thing').value.trim();
  const thing = byName.get(typed.toLowerCase());
  const type = $('action').value;
  if (KIND[type] && !thing && !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(typed)) return toast('Escolha um da lista.', 'err');
  const body = {
    name: $('name').value,
    trigger: { type: $('trigger').value, ...chosen, min: $('coins').value, amount: $('likes').value, word: $('word').value, each: $('each').checked },
    action: { type, id: thing?.id || typed, name: thing?.name || '', count: $('count').value, seconds: $('seconds').value, level: $('level').value, value: $('time').value, command: $('command').value },
  };
  if (await run(() => api(`/api/jogos/acoes${editing ? `/${editing}` : ''}`, editing ? 'PUT' : 'POST', body), 'Salvo.')) reset();
});

// ---------- overlay ----------
const setLink = () => { const link = withTheme(`${base}/overlay/jogos`, $('theme-slot').querySelector('select').value); $('link').value = link; $('preview').src = previewOf(link); };
const loadLists = async () => { lists = await api('/api/jogos/lista'); const keep = $('thing').value; loadThings(); $('thing').value = keep; };

const [g, info] = await Promise.all([api('/api/gifts'), api('/api/status'), loadLists()]);
gifts = g;
const base = overlayBase(info.port);
$('theme-slot').innerHTML = themeSelect();
$('theme-slot').addEventListener('change', setLink);
document.querySelector('[data-copy]').addEventListener('click', async () => { await navigator.clipboard.writeText($('link').value); toast('Link copiado.'); });
setLink();
reset();
renderRules();
connectLive({ onHello: ({ games }) => render(games), onGames: render, onGameLists: loadLists });
