import { connectLive, escapeHtml } from '/shared/live-client.js';
import { createGiftPicker } from './gift-picker.js';
import { overlayBase } from './temas.js';

const $ = (id) => document.getElementById(id);
const api = async (url, opts = {}) => {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
  return data;
};
const msg = (id, text, kind = '') => { $(id).className = `msg ${kind}`; $(id).textContent = text; };

let members = [];
let media = [];
let editing = '';
const picker = createGiftPicker({ search: $('gift-search'), grid: $('gift-grid'), empty: $('gift-empty'), chosenLabel: $('gift-chosen'), onChange: () => { $('pick').open = false; } });
$('gift-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });

// ---------- vídeo ----------
// Mostra o vídeo escolhido e avisa se ele não abre ou não é vertical.
function shot() {
  const m = media.find((x) => x.file === $('file').value);
  $('shot').hidden = !m;
  msg('up-msg', '');
  if (!m) { $('shot').innerHTML = ''; return; }
  const el = document.createElement(m.kind === 'video' ? 'video' : 'img');
  const check = (w, h) => {
    if (!w) msg('up-msg', 'Só o som abriu: a imagem está num formato que o overlay não mostra. Converta pra MP4 (H.264).', 'err');
    else if (w > h) msg('up-msg', 'Esse vídeo é horizontal: vai sobrar espaço em cima e embaixo.');
  };
  el.onloadedmetadata = () => check(el.videoWidth, el.videoHeight);
  el.onload = () => check(el.naturalWidth, el.naturalHeight);
  el.onerror = () => msg('up-msg', 'Esse arquivo não abre no overlay. Converta pra MP4 (H.264).', 'err');
  if (m.kind === 'video') { el.controls = true; el.preload = 'metadata'; el.volume = $('volume').value / 100; }
  el.src = m.url;
  $('shot').replaceChildren(el);
}
function renderMedia(selected = $('file').value) {
  $('file').innerHTML = `<option value="">${media.length ? 'ou um já enviado…' : 'nenhum enviado ainda'}</option>${media.map((m) => `<option value="${escapeHtml(m.file)}">${m.kind === 'video' ? '🎬' : '🖼️'} ${escapeHtml(m.file)}</option>`).join('')}`;
  $('file').value = media.some((m) => m.file === selected) ? selected : '';
  shot();
}
async function loadMedia(selected) { media = (await api('/api/midia')).filter((m) => m.kind !== 'audio'); renderMedia(selected); }
$('file').addEventListener('change', shot);
$('volume').addEventListener('input', () => { $('vol-val').textContent = `${$('volume').value}%`; const v = $('shot').querySelector('video'); if (v) v.volume = $('volume').value / 100; });
$('upload').addEventListener('change', async () => {
  const f = $('upload').files[0];
  if (!f) return;
  $('save').disabled = true;
  msg('up-msg', `Copiando ${f.name}…`);
  try {
    if (f.size > 300 * 1048576) throw new Error('O vídeo passa de 300 MB. Use um menor.');
    const res = await fetch('/api/midia', { method: 'POST', headers: { 'x-filename': encodeURIComponent(f.name), 'Content-Type': 'application/octet-stream' }, body: f });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Não consegui copiar o vídeo.');
    await loadMedia(data.file);
  } catch (err) { msg('up-msg', err.message, 'err'); }
  $('upload').value = '';
  $('save').disabled = false;
});

// ---------- formulário ----------
function reset(m = null) {
  editing = m?.id || '';
  $('username').value = m ? `@${m.username}` : '';
  picker.value = m ? { giftId: m.giftId, giftName: m.giftName, image: imageOf(m) } : null;
  $('pick').open = false;
  $('volume').value = m?.volume ?? 100;
  $('vol-val').textContent = `${$('volume').value}%`;
  renderMedia(m?.file || '');
  $('form-title').textContent = m ? `Editando @${m.username}` : 'Novo membro';
  $('save').textContent = m ? 'Salvar' : 'Adicionar';
  $('cancel').hidden = !m;
  msg('form-msg', '');
}
$('cancel').addEventListener('click', () => reset());
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const g = picker.value;
  const body = { username: $('username').value, giftId: g?.giftId || '', giftName: g?.giftName || '', file: $('file').value, volume: Number($('volume').value) };
  try {
    await api(editing ? `/api/membros/${editing}` : '/api/membros', { method: editing ? 'PUT' : 'POST', body: JSON.stringify(body) });
    toast(editing ? 'Membro atualizado.' : 'Membro adicionado.');
    reset();
    await load();
  } catch (err) { msg('form-msg', err.message, 'err'); }
});

// ---------- lista ----------
const imageOf = (m) => picker.gifts.find((g) => (m.giftId ? g.id === m.giftId : g.name === m.giftName))?.image || '';
function render() {
  $('list').innerHTML = members.map((m) => `<li class="${m.enabled ? '' : 'off'}" data-id="${m.id}">
    <label class="switch" title="Ligar/desligar"><input type="checkbox" data-toggle ${m.enabled ? 'checked' : ''}><span></span></label>
    ${imageOf(m) ? `<img src="${escapeHtml(imageOf(m))}" alt="">` : '<span class="icon">🎁</span>'}
    <div class="desc"><b>@${escapeHtml(m.username)}</b> · ${escapeHtml(m.giftName)}<small>🎬 ${escapeHtml(m.file)} · volume ${m.volume}%</small></div>
    <button class="secondary small" data-test title="Toca no overlay">Testar</button>
    <button class="secondary small" data-edit>Editar</button>
    <button class="secondary small" data-del>Apagar</button>
  </li>`).join('') || '<li class="empty-msg">Nenhum membro ainda.</li>';
}
$('list').addEventListener('click', async (e) => {
  const m = members.find((x) => x.id === e.target.closest('li[data-id]')?.dataset.id);
  if (!m) return;
  try {
    if (e.target.matches('[data-toggle]')) { await api(`/api/membros/${m.id}`, { method: 'PUT', body: JSON.stringify({ enabled: e.target.checked }) }); await load(); }
    else if (e.target.matches('[data-test]')) await api(`/api/membros/${m.id}/testar`, { method: 'POST' });
    else if (e.target.matches('[data-edit]')) { reset(m); scrollTo({ top: 0, behavior: 'smooth' }); }
    else if (e.target.matches('[data-del]')) {
      if (!await ask(`Apagar o vídeo de @${m.username} com ${m.giftName}? O arquivo continua na biblioteca.`, { ok: 'Apagar', danger: true })) return;
      await api(`/api/membros/${m.id}`, { method: 'DELETE' });
      if (editing === m.id) reset();
      await load();
    }
  } catch (err) { toast(err.message, 'err'); await load(); }
});
async function load() { members = await api('/api/membros'); render(); }

$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('link').value); } catch { $('link').select(); document.execCommand('copy'); }
  $('copy').textContent = 'Copiado!'; setTimeout(() => ($('copy').textContent = 'Copiar'), 1500);
});

const [info, gifts, rank] = await Promise.all([api('/api/status'), api('/api/gifts'), api('/api/rankings')]);
$('link').value = `${overlayBase(info.port)}/overlay/membros`;
picker.setGifts(gifts);
const people = new Map([...rank.coins, ...rank.likes].filter((u) => u.username).map((u) => [u.username, u.nickname]));
$('people').innerHTML = [...people].map(([u, n]) => `<option value="@${escapeHtml(u)}">${escapeHtml(n || '')}</option>`).join('');
await loadMedia('');
await load();
connectLive({});
