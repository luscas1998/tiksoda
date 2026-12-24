import { connectLive, escapeHtml, formatNumber } from '/shared/live-client.js';
import { themeSelect, withTheme, previewOf, overlayBase } from './temas.js';

const $ = (id) => document.getElementById(id);
const api = async (url, opts = {}) => {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
  return data;
};
const post = async (url, body = {}) => { try { render(await api(url, { method: 'POST', body: JSON.stringify(body) })); return true; } catch (err) { toast(err.message, 'err'); return false; } };
const FASES = { parado: 'Parado', contagem: 'Começando…', valendo: 'Valendo', apurando: 'Conferindo os últimos lances…', fim: 'Encerrado' };
const nome = (u) => escapeHtml(u.nickname || u.username);
let st = { phase: 'parado' };

function setTime(s) { $('min').value = Math.floor(s / 60); $('sec').value = s % 60; }
const total = () => (Number($('min').value) || 0) * 60 + (Number($('sec').value) || 0);

function render(a) {
  if (!a) return;
  st = a;
  const rolando = ['contagem', 'valendo', 'apurando'].includes(a.phase);
  $('start').disabled = rolando;
  $('end').disabled = a.phase !== 'valendo';
  $('clear').disabled = a.phase === 'parado';
  $('clear').textContent = a.phase === 'fim' ? 'Tirar da tela' : 'Cancelar';
  $('test').disabled = a.phase !== 'valendo';
  $('phase').textContent = FASES[a.phase];
  $('rank').innerHTML = a.top.map((b) => `<li><span>${nome(b)}</span><b>${formatNumber(b.coins)} 🪙</b></li>`).join('') || '<li class="vazio">Nenhum lance.</li>';
  $('history').innerHTML = a.history.map((h) => `<li><time>${new Date(h.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>${h.winner ? `🏆 <b>${nome(h.winner)}</b> (@${escapeHtml(h.winner.username)}) com ${formatNumber(h.winner.coins)} 🪙` : 'Sem lances'}${h.prize ? ` · ${escapeHtml(h.prize)}` : ''} <span class="hint">total ${formatNumber(h.total)} 🪙</span></li>`).join('') || '<li class="empty-msg">Nenhum ainda.</li>';
  clock();
}
function clock() {
  const at = st.phase === 'contagem' ? st.startsAt : st.phase === 'valendo' ? st.endsAt : 0;
  const s = at ? Math.max(0, Math.ceil((at - Date.now()) / 1000)) : 0;
  $('clock').textContent = at ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
}
setInterval(clock, 250);

$('presets').addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b) setTime(Number(b.dataset.s)); });
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (total() < 10) return toast('O tempo mínimo é 10 segundos.', 'err');
  post('/api/leilao/iniciar', { seconds: total() });
});
$('end').addEventListener('click', () => post('/api/leilao/encerrar'));
$('test').addEventListener('click', () => post('/api/leilao/teste'));
$('clear').addEventListener('click', async () => {
  if (st.phase !== 'fim' && !(await ask('Cancelar o leilão? O placar é apagado e ninguém ganha.', { ok: 'Cancelar leilão', cancel: 'Voltar', danger: true }))) return;
  post('/api/leilao/limpar');
});

let base = '';
const versao = () => document.querySelector('[name=versao]:checked').value;
function setLink() {
  const mini = versao() !== 'leilao';
  $('size').textContent = mini ? '360 x 250' : '560 x 640';
  $('box').classList.toggle('mini', mini);
  const link = withTheme(`${base}/overlay/${versao()}`, $('theme-slot').querySelector('select').value); $('link').value = link; 
  $('preview').src = previewOf(link);
}
$('theme-slot').innerHTML = themeSelect('');
$('theme-slot').addEventListener('change', setLink);
$('versao').addEventListener('change', setLink);
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const input = b.parentElement.querySelector('input');
  try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
  b.textContent = 'Copiado!'; setTimeout(() => (b.textContent = 'Copiar'), 1500);
});

const info = await api('/api/status');
base = overlayBase(info.port);
setLink();
const data = await api('/api/leilao');
setTime(data.config.seconds);
render(data);
connectLive({ onHello: ({ auction }) => render(auction), onAuction: render });
