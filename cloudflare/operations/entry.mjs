import html from './public/index.html';
import css from './public/console.css';
import script from './public/console.mjs?text';
import { handleOperations, reconcileOperationsStorage } from './index.mjs';

const assets = new Map([
  ['/',['text/html; charset=utf-8',html]],
  ['/console.css',['text/css; charset=utf-8',css]],
  ['/console.mjs',['text/javascript; charset=utf-8',script]],
]);
const assetService = {
  fetch(request) {
    const asset = assets.get(new URL(request.url).pathname);
    return asset ? new Response(request.method === 'HEAD' ? null : asset[1],
      { headers:{ 'content-type':asset[0] } }) : new Response(null,{ status:404 });
  },
};
export default {
  fetch: (request, env) => handleOperations(request,{ ...env, ASSETS:assetService }),
  scheduled: (_event, env, ctx) => ctx.waitUntil(reconcileOperationsStorage(env).catch(() => {
    console.error('Ops scheduled storage inventory failed');
  })),
};
