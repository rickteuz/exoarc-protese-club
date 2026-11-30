import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const envText = await readFile(new URL('../.env.local', import.meta.url), 'utf8').catch(() => {
  throw new Error('Crie .env.local com VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY antes de compilar o portal.');
});

const env = Object.fromEntries(envText.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#')).map((line) => {
  const separator = line.indexOf('=');
  return separator < 0 ? [line.trim(), ''] : [line.slice(0, separator).trim(), line.slice(separator + 1).trim().replace(/^(['"])(.*)\1$/, '$2')];
}));

const url = env.VITE_SUPABASE_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
const r2Api = env.VITE_EXO_R2_API_URL || '';
if (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) throw new Error('VITE_SUPABASE_URL inválida em .env.local.');
if (!key || !key.startsWith('sb_publishable_')) throw new Error('Use a chave sb_publishable_ do projeto ExoHG em .env.local.');

await writeFile(new URL('../portal-config.generated.js', import.meta.url), `export const SUPABASE_URL = ${JSON.stringify(url)};\nexport const SUPABASE_PUBLISHABLE_KEY = ${JSON.stringify(key)};\nexport const EXO_R2_API_URL = ${JSON.stringify(r2Api)};\n`);
await writeFile(new URL('../editor-config.generated.js', import.meta.url), `export const SUPABASE_URL = ${JSON.stringify(url)};\nexport const SUPABASE_PUBLISHABLE_KEY = ${JSON.stringify(key)};\nexport const EXO_R2_API_URL = ${JSON.stringify(r2Api)};\n`);
await build({
  entryPoints: [fileURLToPath(new URL('../portal-app.js', import.meta.url))],
  outfile: fileURLToPath(new URL('../portal.bundle.js', import.meta.url)),
  bundle: true,
  format: 'esm',
  target: 'es2020',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
});
await build({
  entryPoints: [fileURLToPath(new URL('../editor-case.js', import.meta.url))],
  outfile: fileURLToPath(new URL('../editor-case.bundle.js', import.meta.url)),
  bundle: true,
  format: 'esm',
  target: 'es2020',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
});
console.log('Portal e integração do ExoArc compilados. A chave publishable é pública; nunca use service_role no navegador.');
