// Guarda no projeto (public/presentes) os presentes que o app já capturou: nome, valor e ícone.
//   npm run presentes            usa os dados do TikSoda instalado (%APPDATA%\TikSoda)
//   npm run presentes -- PASTA   usa outra pasta de dados
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { downloadIcons, extractGifts, iconKey, regionOf } from '../src/giftData.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/presentes');
const FILE = path.join(OUT, 'lista.json');
const from = process.argv[2] || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'TikSoda');
const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

const data = read(path.join(from, 'gifts.json'));
if (!data) throw new Error(`Não achei gifts.json em ${from}`);
const old = read(FILE);
const before = new Map((old?.gifts || []).map((g) => [g.id, g]));
const gifts = new Map(before);
for (const g of Object.values(data.gifts)) {
  if (/^\d+$/.test(g.id)) gifts.set(g.id, { id: g.id, name: g.name, coins: g.coins, image: g.image, ...(g.off ? { off: true } : {}) });
}
// Versões antigas não guardavam de que país veio a lista: tira da última resposta do TikTok.
let lists = data.lists;
if (!lists) {
  const raw = read(path.join(from, 'gifts-raw.json'));
  const ids = raw ? raw.responses.flatMap((r) => extractGifts(r.json)).map((g) => g.id) : [];
  lists = ids.length ? { [regionOf(raw.responses)]: { at: Date.parse(raw.savedAt), ids } } : {};
}

const has = (g) => existsSync(path.join(OUT, `${g.id}.webp`)) && iconKey(before.get(g.id)?.image) === iconKey(g.image);
const missing = [...gifts.values()].filter((g) => !has(g));
const ok = await downloadIcons(missing, OUT);
const sorted = [...gifts.values()].sort((a, b) => a.coins - b.coins || Number(a.id) - Number(b.id));
const line = (v) => `    ${JSON.stringify(v)}`;
writeFileSync(FILE, `{\n  "updatedAt": ${data.importedAt || Date.now()},\n  "lists": ${JSON.stringify(lists)},\n  "gifts": [\n${sorted.map(line).join(',\n')}\n  ]\n}\n`);
console.log(`${sorted.length} presentes, ${ok.length} ícones baixados, ${missing.length - ok.length} falharam. Listas: ${Object.entries(lists).map(([r, l]) => `${r} (${l.ids.length})`).join(', ')}`);
