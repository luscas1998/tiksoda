// Comandos do chat. O campo do painel aceita vários, separados por vírgula: "!musica, !pedir".
// Maiúscula, acento e "! musica" (com espaço) não fazem diferença.

export const plain = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f\u200b-\u200f\ufe0f]/g, '').toLowerCase();

const MAX = 10;

// Texto do campo -> lista arrumada, sem repetidos. Vazio: usa o padrão (def pode ser '').
export function cleanCommands(value, def = '') {
  const seen = new Set();
  const out = [];
  for (const part of String(value ?? '').split(/[,;\n]+/)) {
    const c = part.trim().replace(/^[!！]\s+/, '!').split(/\s+/)[0].slice(0, 30).toLowerCase();
    if (!c || c === '!' || seen.has(plain(c))) continue;
    seen.add(plain(c));
    out.push(c);
  }
  return out.slice(0, MAX).join(', ') || def;
}

// O primeiro é o que aparece nos overlays.
export const mainCommand = (value) => String(value ?? '').split(',')[0].trim();

// Se a mensagem começa com um dos comandos, devolve o resto dela ('' se só tem o comando); senão, null.
export function matchCommand(text, commands) {
  const m = /^[\s\u200b-\u200f]*([!！]\s*)?(\S+)\s*([\s\S]*)$/.exec(String(text ?? ''));
  if (!m) return null;
  const word = (m[1] ? '!' : '') + plain(m[2]);
  const said = [word, word.replace(/[!?.,;:…]+$/, '')]; // "!pular!!" também vale
  return String(commands ?? '').split(',').some((c) => { const k = plain(c).trim(); return k && said.includes(k); }) ? m[3].trim() : null;
}
