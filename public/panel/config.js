import { connectLive, escapeHtml, formatNumber } from '/shared/live-client.js';
import { setupGiftRefresh } from './gift-picker.js';

const $ = (id) => document.getElementById(id);
const api = async (url, opts = {}) => {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
  return data;
};
const local = (k, def) => { try { return localStorage.getItem(k) ?? def; } catch { return def; } };
const setLocal = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } };

async function load() {
  const [cfg, info, mensal] = await Promise.all([api('/api/config'), api('/api/status'), api('/api/mensal')]);
  $('username').value = cfg.username || '';
  $('my-username').value = mensal.myUsername || '';
  $('auto-connect').checked = cfg.autoConnect;
  $('auto-retry').checked = cfg.autoRetry;
  $('auto-close').checked = cfg.autoClose;
  $('ver').textContent = `TikSoda ${info.version}${info.packaged ? ' (app do Windows)' : ''}`;
  $('data-dir').textContent = info.dataDir;
}

$('f-user').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/config', { method: 'PUT', body: JSON.stringify({ username: $('username').value }) });
  toast('@ da live salvo.');
});
$('f-my').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/mensal/meu-usuario', { method: 'POST', body: JSON.stringify({ username: $('my-username').value }) });
  toast('@ do ranking do mês salvo.');
});
for (const id of ['auto-connect', 'auto-retry', 'auto-close']) {
  $(id).addEventListener('change', async () => {
    await api('/api/config', { method: 'PUT', body: JSON.stringify({ autoConnect: $('auto-connect').checked, autoRetry: $('auto-retry').checked, autoClose: $('auto-close').checked }) });
    toast('Preferência salva.');
  });
}

$('previews').checked = local('tiksoda:previas', '1') !== '0';
$('previews').addEventListener('change', () => { setLocal('tiksoda:previas', $('previews').checked ? '1' : '0'); toast($('previews').checked ? 'Prévias ligadas.' : 'Prévias desligadas.'); });
$('anims').checked = local('tiksoda:anim', '1') !== '0';
$('anims').addEventListener('change', () => {
  setLocal('tiksoda:anim', $('anims').checked ? '1' : '0');
  document.documentElement.classList.toggle('no-anim', !$('anims').checked);
  toast('Preferência salva.');
});

$('restore').addEventListener('change', async () => {
  const file = $('restore').files[0];
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('Esse arquivo não é um backup válido.', 'err'); return; }
  if (!(await ask('Restaurar este backup? Ações, metas, roletas e TTS atuais serão trocados pelos do arquivo.', { ok: 'Restaurar', danger: true }))) return;
  try {
    const r = await api('/api/backup', { method: 'POST', body: JSON.stringify(data) });
    toast(`Backup restaurado (${r.restored.length} arquivos).`);
    load();
  } catch (err) { toast(err.message, 'err'); }
  $('restore').value = '';
});

$('open-dir').addEventListener('click', () => api('/api/abrir-pasta', { method: 'POST' }).then(() => toast('Pasta aberta.')).catch((e) => toast(e.message, 'err')));

async function loadShortcuts() {
  const a = await api('/api/atalhos').catch(() => ({}));
  if (!a.supported) return;
  $('win-card').hidden = false;
  for (const el of document.querySelectorAll('[data-atalho]')) el.checked = !!a[el.dataset.atalho];
}
for (const el of document.querySelectorAll('[data-atalho]')) {
  el.addEventListener('change', async () => {
    try {
      await api('/api/atalhos', { method: 'POST', body: JSON.stringify({ onde: el.dataset.atalho, ativo: el.checked }) });
      toast(el.checked ? 'Atalho criado.' : 'Atalho removido.');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'err'); }
  });
}
loadShortcuts();

// ---------- presentes ----------
const PAISES = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
let gifts = [];
function renderGifts() {
  if (!$('gift-all').open) return;
  const q = $('gift-search').value.trim().toLowerCase();
  const list = gifts.filter((g) => !!g.off === $('gift-off').checked && (!q || g.name.toLowerCase().includes(q) || String(g.coins) === q));
  $('gift-grid').innerHTML = list.map((g) => `<div class="gift ${g.off ? 'off' : ''}"><img src="${escapeHtml(g.image)}" alt="" loading="lazy"><span>${escapeHtml(g.name)}</span><small>🪙 ${formatNumber(g.coins)}</small></div>`).join('') || '<p class="hint">Nenhum.</p>';
}
async function loadGifts() {
  const [sum, list] = await Promise.all([api('/api/gifts/resumo'), api('/api/gifts')]);
  gifts = list;
  $('gift-total').textContent = `${sum.total} ativos${sum.off ? ` · ${sum.off} desativados` : ''}`;
  const last = sum.regions[0];
  const pais = last && last.region !== '?' ? ` (live de: ${PAISES.of(last.region)})` : '';
  $('gift-when').textContent = sum.updatedAt ? `Atualizada em ${new Date(sum.updatedAt).toLocaleDateString('pt-BR')}${pais}` : '';
  renderGifts();
}
$('gift-all').addEventListener('toggle', renderGifts);
$('gift-search').addEventListener('input', renderGifts);
$('gift-off').addEventListener('change', renderGifts);
setupGiftRefresh($('gift-refresh'), $('gift-msg'), loadGifts);
loadGifts();

$('quit').addEventListener('click', () => document.getElementById('btn-quit').click());

load();
connectLive({});
