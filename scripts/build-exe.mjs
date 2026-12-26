// Gera dist/TikSoda.exe (Windows x64), um único arquivo com tudo dentro (Node + app).
//   npm run build:exe
// Passos: junta o código num arquivo só (esbuild), baixa o Node base do pkg,
// coloca ícone, nome e versão nele, tira a janela preta (modo janela) e empacota.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ResEdit from 'resedit';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgJson = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkgJson.version;
const NODE = 'node22';
const BUILD = path.join(ROOT, 'build');
const DIST = path.join(ROOT, 'dist');
// Roda a ferramenta pelo próprio Node, sem shell: funciona igual no Windows e no Linux.
const require = createRequire(import.meta.url);
function run(tool, args, env = {}) {
  const file = require.resolve(`${tool}/package.json`);
  const { bin } = JSON.parse(readFileSync(file, 'utf8'));
  const script = path.join(path.dirname(file), typeof bin === 'string' ? bin : Object.values(bin)[0]);
  execFileSync(process.execPath, [script, ...args], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
}

// O leitor de WebP procura o arquivo .wasm ao lado dele; no .exe ele vai dentro do próprio código.
const webpInside = {
  name: 'webp-dentro',
  setup(b) {
    b.onLoad({ filter: /@cwasm[\\/]webp[\\/]index\.js$/ }, ({ path: file }) => {
      const read = "fs.readFileSync(path.join(__dirname, 'webp.wasm'))";
      const code = readFileSync(file, 'utf8');
      if (!code.includes(read)) throw new Error('@cwasm/webp mudou: ajuste o build-exe.');
      return { contents: code.replace(read, `Buffer.from('${readFileSync(path.join(path.dirname(file), 'webp.wasm')).toString('base64')}', 'base64')`) };
    });
  },
};

mkdirSync(BUILD, { recursive: true });
mkdirSync(DIST, { recursive: true });

console.log('1/4 Juntando o código…');
await build({
  absWorkingDir: ROOT, entryPoints: ['src/main.js'], bundle: true, platform: 'node', format: 'cjs', target: 'node22', minifySyntax: true,
  outfile: path.join(BUILD, 'tiksoda.cjs'),
  define: { 'import.meta.url': '__tiksoda_url' },
  banner: { js: "var __tiksoda_url = require('url').pathToFileURL(__filename).href;" },
  logLevel: 'warning', plugins: [webpInside],
});

console.log('2/4 Baixando o Node base…');
const cache = path.join(BUILD, 'pkg-cache');
run('@yao-pkg/pkg-fetch', ['-n', NODE, '-p', 'win', '-a', 'x64'], { PKG_CACHE_PATH: cache });
const fetched = readdirSync(cache, { recursive: true }).filter((f) => /fetched-.*-win-x64$/.test(f)).map((f) => path.join(cache, f)).pop();
if (!fetched) throw new Error('Node base não encontrado no cache do pkg.');

console.log('3/4 Ícone, nome e versão…');
const exe = ResEdit.NtExecutable.from(readFileSync(fetched), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);
const ico = ResEdit.Data.IconFile.from(readFileSync(path.join(ROOT, 'assets', 'icon.ico')));
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map((i) => i.data));
const [vi] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
const [a, b, c] = VERSION.split('.').map(Number);
vi.setFileVersion(a, b, c, 0, 1033);
vi.setProductVersion(a, b, c, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, {
  FileDescription: 'TikSoda', ProductName: 'TikSoda', CompanyName: 'TikSoda',
  OriginalFilename: 'TikSoda.exe', InternalName: 'TikSoda', LegalCopyright: 'Uso pessoal',
  FileVersion: VERSION, ProductVersion: VERSION,
});
vi.outputToResourceEntries(res.entries);
res.outputResource(exe);
let base = Buffer.from(exe.generate());
// Subsistema "janela" (2) em vez de "console" (3): abre sem a janela preta.
const pe = base.readUInt32LE(0x3c);
base.writeUInt16LE(2, pe + 0x5c);
const patched = path.join(BUILD, 'node-tiksoda.exe');
writeFileSync(patched, base);

console.log('4/4 Empacotando…');
const out = path.join(DIST, 'TikSoda.exe');
if (existsSync(out)) rmSync(out);
run('@yao-pkg/pkg', [path.join(BUILD, 'tiksoda.cjs'), '--config', 'pkg.config.json', '--no-bytecode', '--public-packages', '*', '--public', '--targets', `${NODE}-win-x64`, '--output', out, '--compress', 'Brotli'],
  { PKG_NODE_PATH: patched, PKG_CACHE_PATH: cache });
console.log(`Pronto: ${out}`);
