import { bindings, defineConfig, triggers } from 'cf/config';
import { SUPABASE_PUBLISHABLE_KEY } from '../../editor-config.generated.js';

const appOrigins = process.env.EXO_APP_URLS?.trim() ||
  'https://protese-club-exo-implant-cad.vercel.app,http://127.0.0.1:4175,http://localhost:4175';

export default defineConfig({
  worker: {
    name: 'exo-arc-case-files',
    entrypoint: './index.js',
    compatibilityDate: '2026-11-18',
    triggers: [triggers.scheduled({ schedule: '0 3 * * *' })],
    env: {
      CASE_FILES: bindings.r2({ name: 'exo-patient-cases' }),
      CASE_RATE_LIMIT: bindings.rateLimit({ namespace: '98423761', simple: { limit: 120, period: 60 } }),
      CASE_EDGE_RATE_LIMIT: bindings.rateLimit({ namespace: '98423767', simple: { limit: 120, period: 60 } }),
      SUPABASE_URL: bindings.text('https://jzzlsvmypvdzodfuyxcp.supabase.co'),
      SUPABASE_PUBLISHABLE_KEY: bindings.text(SUPABASE_PUBLISHABLE_KEY),
      APP_ORIGINS: bindings.text(appOrigins),
    },
  },
});
