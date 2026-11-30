import { bindings, defineConfig, triggers } from 'cf/config';
import { SUPABASE_PUBLISHABLE_KEY } from '../../editor-config.generated.js';
import { operationsPublicUrl } from './routing.mjs';

const rawOrigin = process.env.EXO_OPS_ORIGIN || '';
const path = process.env.EXO_OPS_PATH || '';
const issuer = process.env.EXO_OPS_ACCESS_ISSUER || '';
const audience = process.env.EXO_OPS_ACCESS_AUD || '';
const recover = process.env.EXO_OPS_RECOVERY_URL || '';
const publicUrl = operationsPublicUrl(rawOrigin, path);
const recoveryUrl = URL.parse(recover);
if (!publicUrl ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience ||
    recoveryUrl?.protocol !== 'https:' || recoveryUrl.pathname !== '/portal.html') {
  throw new Error('Configure domínio interno, caminho de Operações, emissor, audiência do Access e callback de recuperação HTTPS.');
}

export default defineConfig({
  worker:{
    name:'exo-arc-operations',
    entrypoint:'./.build/worker.mjs',
    compatibilityDate:'2026-11-18',
    workersDev:false,
    previewUrls:false,
    domains:[publicUrl.hostname],
    triggers:[triggers.scheduled({ schedule:'*/30 * * * *' })],
    env:{
      OPS_ORIGIN:bindings.text(publicUrl.origin),
      OPS_PATH:bindings.text(path),
      CF_ACCESS_ISSUER:bindings.text(issuer),
      CF_ACCESS_AUD:bindings.text(audience),
      OPS_RECOVERY_URL:bindings.text(recoveryUrl.href),
      SUPABASE_URL:bindings.text('https://jzzlsvmypvdzodfuyxcp.supabase.co'),
      SUPABASE_PUBLISHABLE_KEY:bindings.text(SUPABASE_PUBLISHABLE_KEY),
      OPS_RATE_LIMIT:bindings.rateLimit({ namespace:'98423765', simple:{ limit:120,period:60 } }),
      OPS_LOGIN_RATE_LIMIT:bindings.rateLimit({ namespace:'98423766', simple:{ limit:5,period:60 } }),
      CASE_FILES:bindings.r2({ name:'exo-patient-cases' }),
    },
  },
});
