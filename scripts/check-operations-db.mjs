import assert from 'node:assert/strict';
import { readFile,readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

if (!process.env.EXO_PGLITE_MODULE) throw new Error('Informe EXO_PGLITE_MODULE com o caminho do módulo PGlite isolado.');
const moduleUrl = pathToFileURL(process.env.EXO_PGLITE_MODULE);
const { PGlite } = await import(moduleUrl);
const { pgcrypto } = await import(new URL('./contrib/pgcrypto.js',moduleUrl));
const db = new PGlite({ extensions:{ pgcrypto } });
const clinic = '33713abc-bc89-4a11-8912-a2a23617a760';
const user = 'addc847b-8127-40a1-84e4-f891061ab15e';
const session = '2ab88717-a431-46a6-b022-2cf8942ed481';
const patient = 'f37e0436-727e-4f0b-92fc-8c8a425f3b4f';
const caseId = '7147c0ce-32e2-494d-8b06-54d483b08760';
const dir = new URL('../supabase/migrations/',import.meta.url);
try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions; CREATE SCHEMA vault;
    CREATE TABLE auth.users(id uuid primary key, email text, created_at timestamptz default now(), email_confirmed_at timestamptz, last_sign_in_at timestamptz);
    CREATE TABLE auth.sessions(id uuid primary key, user_id uuid references auth.users(id),not_after timestamptz);
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT auth.jwt()->>'role' $$;
    GRANT USAGE ON SCHEMA auth TO authenticated,anon,service_role;
    CREATE TABLE storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,owner uuid);
    CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array($1,'/') $$;
    CREATE TABLE vault.decrypted_secrets(name text,decrypted_secret text);
    INSERT INTO vault.decrypted_secrets VALUES ('exo_r2_accounting_secret','fixture-account'),('exo_r2_retention_secret','fixture-retention');
  `);
  const migrations = (await readdir(dir)).sort().filter(file => !file.includes('wedly') && !file.includes('legacy_rls'));
  for (const file of migrations) {
    try { await db.exec(await readFile(new URL(file,dir),'utf8')); }
    catch (error) { throw new Error(file + ': ' + error.message, { cause:error }); }
  }
  const query = async (sql, params = []) => (await db.query(sql,params)).rows;
  const scalar = async (sql, params) => (await query(sql,params))[0]?.value;
  const dispatch = (action,data = {}, subject = 'operator') => scalar(
    'select public.exo_ops_dispatch($1,$2,$3,$4) value',[subject,subject + '@example.test',action,data]);
  const storage = (action,key,data = {},secret = 'fixture-account') => scalar(
    'select public.exo_r2_account($1,$2,$3,$4,$5,$6) value',[secret,action,clinic,caseId,key,data]);
  await query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[user,'operator@example.test']);
  await query('insert into auth.sessions(id,user_id) values($1,$2)',[session,user]);
  await query('insert into public.exo_clinics(id,owner_id,name) values($1,$2,$3)',[clinic,user,'Clínica Teste']);
  await query('insert into exo_ops_private.admin_enrollments(user_id,email) values($1,$2)',[user,'operator@example.test']);
  const bootstrap = (subject,email) => scalar('select public.exo_ops_claim_admin($1,$2,$3,$4) value',[subject,email,user,session]);
  assert.equal(await bootstrap('wrong','other@example.test'),false);
  assert.equal(await bootstrap('operator','operator@example.test'),true);
  assert.equal(await bootstrap('other-subject','operator@example.test'),false);
  await db.exec(`insert into exo_ops_private.staff(subject,email,role) values
    ('audit','audit@example.test','audit'),('approver','approver@example.test','admin')`);
  const claims = JSON.stringify({ role:'authenticated',aal:'aal2',sub:user,session_id:session });
  await query("select set_config('request.jwt.claims',$1,false)",[claims]);
  await query('insert into public.exo_patients(id,clinic_id,full_name) values($1,$2,$3)',[patient,clinic,'Paciente de Teste']);
  await query("insert into public.exo_cases(id,clinic_id,patient_id,title,arch) values($1,$2,$3,'Caso fictício','lower')",[caseId,clinic,patient]);
  assert.equal(await scalar('select public.exo_has_patient_billing_access($1,$2) value',[clinic,patient]),false);
  const input = { clinic_id:clinic,kind:'trial',days:14,patient_limit:1,unique_patient_limit:1,storage_limit:100,reason:'Teste válido' };
  assert.equal((await dispatch('benefit',input,'audit')).denied,true);
  assert.equal((await dispatch('benefit',input)).ok,true);
  assert.equal((await dispatch('benefit',input)).conflict,'active_benefit');
  assert.equal(await scalar('select public.exo_has_patient_billing_access($1,$2) value',[clinic,patient]),true);
  assert.equal(await scalar("select public.exo_clinic_access_summary($1)->>'source' value",[clinic]),'trial');
  await assert.rejects(query("insert into public.exo_patients(clinic_id,full_name) values($1,'Excedente')",[clinic]),/exo_patient_limit/);
  await query("update public.exo_patients set status='archived' where id=$1",[patient]);
  assert.equal(await scalar('select public.exo_has_patient_billing_access($1,$2) value',[clinic,patient]),false);
  await assert.rejects(query("insert into public.exo_patients(clinic_id,full_name) values($1,'Paciente novo')",[clinic]),/exo_unique_patient_limit/);
  await query("update public.exo_patients set status='active' where id=$1",[patient]);
  assert.equal((await dispatch('clinics'))[0].active,1);
  assert.equal((await dispatch('clinic',{ clinic_id:clinic })).benefits.length,1);
  const purchase = '34bb54f9-ceea-44f2-b5a6-69d317d1789d';
  await query("insert into public.exo_on_demand_purchases(id,clinic_id,patient_id,stripe_checkout_session_id,status,expires_at) values($1,$2,$3,'cs_fixture','paid',now()-interval '1 day')",[purchase,clinic,patient]);
  assert.deepEqual(await scalar("select public.exo_retention_purge_batch('fixture-retention') value"),[]);

  await db.exec('SET ROLE authenticated');
  await assert.rejects(dispatch('dashboard'),/permission denied/);
  await db.exec('RESET ROLE');
  const key = clinic + '/' + caseId + '/sample.stl';
  await assert.rejects(storage('reserve',key,{ bytes:90 },'wrong'),/exo_r2_unauthorized/);
  assert.equal((await storage('reserve',key,{ bytes:90 })).conflict,'inventory_required');
  const scan = await scalar("select public.exo_ops_inventory('operator','operator@example.test',$1,'status') value",[clinic]);
  assert.equal((await scalar("select public.exo_ops_inventory('operator','operator@example.test',$1,'page',$2) value",
    [clinic,{ ...scan,objects:[],next_cursor:null }])).done,true);
  const reservation = await storage('reserve',key,{ bytes:90 });
  assert.ok(reservation.id);
  assert.equal((await storage('reserve',key + '.second',{ bytes:11 })).conflict,'storage_limit');
  await storage('bind',key,{ id:reservation.id,upload_id:'known' });
  assert.equal((await storage('part',key,{ upload_id:'unknown' })).conflict,'upload_unavailable');
  await storage('complete',key,{ upload_id:'known' });
  await assert.rejects(storage('confirm',key,{ id:reservation.id,bytes:89 }),/exo_storage_size_mismatch/);
  await storage('confirm',key,{ id:reservation.id,bytes:90,etag:'recorded' });
  assert.equal((await dispatch('clinic',{ clinic_id:clinic })).storage.bytes,90);
  const currentBenefit = (await dispatch('clinic',{ clinic_id:clinic })).benefits[0];
  await dispatch('benefit_expire',{ clinic_id:clinic,benefit_id:currentBenefit.id,reason:'Teste de retenção' });
  const candidates = await scalar("select public.exo_retention_purge_batch('fixture-retention') value");
  assert.equal(candidates[0].purchase_id,purchase);
  assert.equal((await dispatch('benefit',input)).conflict,'retention');
  assert.equal(await scalar("select public.exo_retention_finalize_purge('fixture-retention',$1,ARRAY[]::text[]) value",[purchase]),true);
  assert.equal((await dispatch('benefit',input)).ok,true);
  const plan = { plan:'clinica',label:'Clínica Teste',included:33,base_price:'price_fixtureBase',addon_price:'price_fixtureAddon',
    base_amount:10000,addon_amount:500,currency:'brl',reason:'Versão de teste' };
  assert.equal((await dispatch('plan_stage',plan,'audit')).denied,true);
  assert.equal((await dispatch('plan_stage',plan)).ok,true);
  const draft = (await dispatch('plan_versions'))[0];
  assert.equal(draft.status,'draft');
  assert.equal(await scalar("select public.exo_billing_plan_version('clinica') value"),null);
  assert.equal((await dispatch('plan_publish',{ version_id:draft.id,reason:'Versão revisada' })).ok,true);
  assert.equal((await scalar("select public.exo_billing_plan_version('clinica') value")).included,33);
  assert.equal((await scalar('select public.exo_billing_catalog() value'))[0].label,plan.label);
  assert.equal((await dispatch('clinic_status',{ clinic_id:clinic,suspended:true,reason:'Operação suspensa' })).ok,true);
  assert.equal(await scalar('select public.exo_has_patient_billing_access($1,$2) value',[clinic,patient]),false);
  assert.equal((await dispatch('revocation',{ user_id:user,reason:'Operação de teste' })).ok,true);
  assert.equal(await scalar('select public.exo_active_session() value'),false);
  const newStaff = { kind:'staff',subject:'new-staff',email:'new-staff@example.test',role:'support',reason:'Novo operador' };
  assert.equal((await dispatch('request_change',newStaff)).ok,true);
  const req = (await dispatch('staff')).requests[0];
  const approval = { request_id:req.id,reason:'Identidade validada' };
  assert.equal((await dispatch('approve_change',approval)).conflict,'different_approver');
  assert.equal((await dispatch('approve_change',approval,'approver')).ok,true);
  assert.equal((await dispatch('identity',{},'new-staff')).role,'support');
  assert.ok((await dispatch('audit')).length >= 5);
  console.log('Banco isolado: migrações, permissões, sessão, cotas, benefícios e aprovação passaram.');
} catch (error) {
  console.error(error.message, error.where || '', error.internalQuery || '');
  process.exitCode = 1;
} finally {
  await db.close();
}
