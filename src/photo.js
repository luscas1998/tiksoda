import webp from '@cwasm/webp';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

// Foto de perfil → pixel art de blocos do Minecraft, em círculo.
// O app escolhe o bloco de cada ponto; o mod só coloca no mundo.

// Bloco e cor média da textura dele (Minecraft 1.21.1). Só blocos lisos, que não caem nem pegam fogo.
const PALETTE = Object.entries({
  gray_concrete: '373a3e', brown_concrete: '603c20', blue_concrete: '2d2f8f', green_concrete: '495b24', purple_concrete: '64209c', cyan_concrete: '157788',
  light_gray_concrete: '7d7d73', white_concrete: 'cfd5d6', red_concrete: '8e2121', pink_concrete: 'd6658f', orange_concrete: 'e06101', light_blue_concrete: '2489c7',
  lime_concrete: '5ea918', magenta_concrete: 'a9309f', yellow_concrete: 'f1af15', black_concrete: '080a0f',
  black_terracotta: '251710', gray_terracotta: '3a2a24', brown_terracotta: '4d3324', blue_terracotta: '4a3c5b', green_terracotta: '4c532a', light_blue_terracotta: '716d8a',
  light_gray_terracotta: '876b62', terracotta: '985e44', white_terracotta: 'd2b2a1', cyan_terracotta: '575b5b', red_terracotta: '8f3d2f', yellow_terracotta: 'ba8523',
  magenta_terracotta: '96586d', lime_terracotta: '687635', orange_terracotta: 'a25426', purple_terracotta: '764656', pink_terracotta: 'a24e4f',
  snow_block: 'f9fefe', brown_mushroom_block: '957051', smooth_quartz: 'ede6e0', smooth_red_sandstone: 'b5621f', smooth_sandstone: 'e0d6aa', clay: 'a1a6b3',
  packed_mud: '8e6b50', smooth_stone: '9f9f9f', andesite: '888889', purpur_block: 'aa7eaa', waxed_copper_block: 'c06c50', end_stone: 'dcdf9e', sponge: 'c4c04b', oxidized_copper: '52a385',
}).map(([id, hex]) => ({ id, lab: lab([0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))) }));
export const BLOCKS = PALETTE.map((p) => p.id);
export const EMPTY = 255; // fora do círculo
export const SIZES = [32, 48, 64];
const RING = BLOCKS.indexOf('white_concrete');

// Cor do jeito que o olho compara (OKLab), a partir de vermelho, verde e azul de 0 a 255.
function lab(rgb) {
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function nearest(rgb) {
  const c = lab(rgb);
  let best = 0, min = Infinity;
  for (let i = 0; i < PALETTE.length; i++) {
    const p = PALETTE[i].lab;
    const d = (c[0] - p[0]) ** 2 + 1.6 * ((c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2);
    if (d < min) { min = d; best = i; }
  }
  return best;
}

/** Abre WebP, JPEG ou PNG pelo conteúdo. Devolve { width, height, data } em RGBA. */
export function decode(bytes) {
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return webp.decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 20, maxMemoryUsageInMB: 200 });
  if (bytes.readUInt32BE(0) === 0x89504e47) {
    if (bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 20e6) throw new Error('Foto grande demais.');
    return PNG.sync.read(bytes);
  }
  throw new Error('Formato de foto desconhecido.');
}

/** Círculo com borda. Um número por ponto, de cima pra baixo, da esquerda pra direita. */
export function toBlocks({ width, height, data }, size) {
  const out = Buffer.alloc(size * size, EMPTY);
  const side = Math.min(width, height), left = (width - side) / 2, top = (height - side) / 2;
  const inner = size - 2, step = side / inner, half = size / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const far = Math.hypot(x + 0.5 - half, y + 0.5 - half);
    if (far > half) continue;
    if (far > half - 1) { out[y * size + x] = RING; continue; }
    // Média dos pontos da foto que caem neste bloco; o transparente vira branco.
    const x0 = Math.floor(left + (x - 1) * step), y0 = Math.floor(top + (y - 1) * step);
    const x1 = Math.max(x0 + 1, Math.floor(left + x * step)), y1 = Math.max(y0 + 1, Math.floor(top + y * step));
    const sum = [0, 0, 0];
    let n = 0;
    for (let v = Math.max(0, y0); v < Math.min(height, y1); v++) for (let u = Math.max(0, x0); u < Math.min(width, x1); u++) {
      const i = (v * width + u) * 4, a = data[i + 3] / 255;
      for (let k = 0; k < 3; k++) sum[k] += data[i + k] * a + 255 * (1 - a);
      n++;
    }
    out[y * size + x] = nearest(sum.map((v) => v / Math.max(1, n)));
  }
  return out;
}

/** Sem foto (teste, ou o TikTok não entregou): um boneco, com uma cor por pessoa. */
export function silhouette(name = '') {
  const colors = [[214, 101, 143], [36, 137, 199], [94, 169, 24], [224, 97, 1], [100, 32, 156], [21, 119, 136]];
  const back = colors[[...name].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % colors.length];
  const n = 128, data = Buffer.alloc(n * n * 4, 255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const person = Math.hypot(x - 63.5, y - 48) < 23 || Math.hypot((x - 63.5) / 1.05, y - 122) < 42;
    data.set(person ? [249, 254, 254] : back, (y * n + x) * 4);
  }
  return { width: n, height: n, data };
}

/** Baixa e converte. Nunca falha: na pior das hipóteses vai o boneco. */
export async function photoArt(user, size) {
  let image = null;
  if (/^https:\/\//.test(user?.avatar || '')) {
    try {
      const res = await fetch(user.avatar, { signal: AbortSignal.timeout(6000) });
      const bytes = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
      if (bytes?.length > 16 && bytes.length < 2_000_000) image = decode(bytes);
    } catch (err) { console.error('Não consegui abrir a foto de perfil:', err.message); }
  }
  return { size, blocks: BLOCKS, dots: toBlocks(image || silhouette(user?.username || user?.nickname), size).toString('base64') };
}
