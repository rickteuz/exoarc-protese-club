import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

await build({
  entryPoints:[fileURLToPath(new URL('../cloudflare/operations/entry.mjs',import.meta.url))],
  outfile:fileURLToPath(new URL('../cloudflare/operations/.build/worker.mjs',import.meta.url)),
  format:'esm', bundle:true, target:'es2022',
  loader:{ '.html':'text','.css':'text' },
  plugins:[{
    name:'operations-browser-source',
    setup(context) {
      context.onResolve({ filter:/console\.mjs\?text$/ }, args => ({ path:new URL('./console.mjs',new URL('../cloudflare/operations/public/',import.meta.url)).href, namespace:'browser-source' }));
      context.onLoad({ filter:/.*/,namespace:'browser-source' },async args => {
        const { readFile } = await import('node:fs/promises');
        return { contents:await readFile(new URL(args.path),'utf8'), loader:'text' };
      });
    },
  }],
});
console.log('Worker de Operações compilado.');
