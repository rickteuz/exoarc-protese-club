const screen = document.querySelector('#screen');
const shell = document.querySelector('.shell');
const navigation = document.querySelector('#navigation');
const notice = document.querySelector('#notice');
const modal = document.querySelector('#action');
const actionForm = document.querySelector('#action-form');
const content = document.querySelector('#action-content');
const esc = value => String(value ?? '—').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;', "'":'&#39;' }[c]));
const date = value => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(value)) : '—';
const numbers = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const gb = bytes => bytes == null ? 'A conferir' : bytes > 0 && bytes < 5e6 ? '< 0,01 GB' : numbers.format(bytes / 1e9) + ' GB';
const money = (amount,currency) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);
const roleLabel = { admin:'Administrador', finance:'Financeiro', support:'Suporte', audit:'Auditoria', local:'Administrador local' };
const labels = {
  subscription:'Assinatura', trial:'Teste gratuito', courtesy:'Cortesia', suspended:'Suspensa', on_demand_or_none:'On Demand / sem plano',
  consultorio:'Consultório', clinica:'Clínica', implantodontia:'Implantodontia', on_demand:'On Demand',
  active:'Ativa', past_due:'Em atraso', unpaid:'Em aberto', paid:'Pago', open:'Aberta', draft:'Rascunho',
  trialing:'Em teste Stripe', canceled:'Cancelada', incomplete:'Incompleta', paused:'Pausada', expired:'Expirado',
  refunded:'Reembolsado', disputed:'Contestado', pending:'Pendente', not_started:'Sem extensão', failed:'Falhou', received:'Recebido',
  benefit:'Benefício concedido', benefit_expire:'Benefício revogado', limits:'Limites ajustados', clinic_status:'Acesso da clínica',
  storage_reconciled:'Armazenamento conferido', recovery:'Recuperação solicitada', recovery_result:'Envio de recuperação',
  revocation:'Sessões revogadas', user_status:'Acesso do usuário', request_change:'Alteração solicitada', approve_change:'Alteração aprovada',
  stripe_requested:'Mudança de plano solicitada', stripe_result:'Retorno da Stripe', export_clinics:'Exportação de clínicas',
  plan_stage:'Versão de plano preparada', plan_publish:'Versão de plano publicada', published:'Publicada', superseded:'Substituída',
  admin_bootstrapped:'Primeiro administrador ativado',
};
const nav = [
  ['overview','◫','Visão geral'],['clinics','▦','Clínicas'],['users','◎','Usuários'],['plans','₿','Planos e cobrança'],
  ['benefits','◇','Testes e cortesias'],['storage','▤','Armazenamento'],['health','◉','Operação','admin finance audit'],
  ['audit','≡','Auditoria','admin audit'],['staff','⚙','Equipe','admin'],
];
const clinicTabs = [['summary','Resumo'],['accounts','Usuários'],['billing','Cobrança'],['benefits','Benefícios'],['storage','Armazenamento'],['history','Histórico']];
let identity;
let renderId = 0;
let display = {};
let activeAction;
let modalOrigin;

function can(roles) { return roles.split(' ').includes(identity?.role); }
function label(code) { return labels[code] || code || '—'; }
function badge(value, tone = '') { return '<span class="badge" data-tone="' + tone + '">' + esc(label(value)) + '</span>'; }
function navLink(path, name) { return '<a href="#' + esc(path) + '">' + esc(name) + '</a>'; }
function route() {
  const hash = location.hash.slice(1);
  const [view = 'overview', value = '', tab = 'summary'] = hash.split('?')[0].split('/');
  const query = new URLSearchParams(hash.split('?')[1]);
  return { view: view || 'overview', value, tab, q: query.get('q') || '', filter: query.get('filter') || '', page: Math.max(0, Number(query.get('page')) || 0) };
}
function linkFor(view, query = {}) {
  const params = new URLSearchParams(Object.entries(query).filter(([,v]) => Boolean(v)));
  return view + (params.size ? '?' + params : '');
}
function toast(message, error = false) {
  notice.textContent = message;
  notice.dataset.error = String(error);
  notice.hidden = !message;
}
async function api(endpoint, { query, data, download = false } = {}) {
  const suffix = query ? '?' + new URLSearchParams(query) : '';
  const response = await fetch('./api/' + endpoint + suffix, {
    cache:'no-store',
    headers:{ 'X-Requested-With':'XMLHttpRequest', ...(data === undefined ? {} : {'Content-Type':'application/json'}) },
    ...(data === undefined ? {} : { method:'POST', body: JSON.stringify(data) }),
  });
  if (response.ok) return download ? response.blob() : response.json();
  const payload = await response.json().catch(() => ({}));
  const messages = {
    retention:'Aguarde a rotina de retenção concluir nesta clínica.',
    active_benefit:'Já existe um benefício vigente. Confira os dados e marque a substituição.',
    benefit_changed:'O benefício foi alterado. Atualize a ficha antes de tentar novamente.',
    different_approver:'Peça a outro administrador para aprovar esta alteração.',
    recovery_wait:'Aguarde um minuto antes de reenviar a recuperação.',
    self_service_role:'O operador afetado não pode solicitar ou aprovar esta mudança de função.',
    stripe_pending:'Outra alteração de cobrança foi solicitada há pouco. Aguarde a confirmação antes de tentar novamente.',
    price_already_registered:'O preço já faz parte de outra versão. Selecione um novo preço mensal.',
  };
  const error = new Error(messages[payload.code] || payload.error ||
    (response.status === 401 ? 'Sua sessão expirou. Atualize a página para entrar novamente.' : 'Não foi possível carregar os dados.'));
  error.code = payload.code;
  error.email = payload.email;
  error.local = payload.local === true;
  throw error;
}
function header(title, subtitle, actions = '') {
  return '<header class="page-header"><div><h1>' + esc(title) + '</h1><p>' + esc(subtitle) + '</p></div><div class="tools">' + actions + '</div></header>';
}
function panel(title, body) { return '<section class="panel"><h2>' + esc(title) + '</h2>' + body + '</section>'; }
function table(columns, rows, empty = 'Nenhum resultado para estes filtros.') {
  if (!rows.length) return '<p class="empty">' + esc(empty) + '</p>';
  return '<div class="table-wrap"><table><thead><tr>' + columns.map(column => '<th scope="col">' + esc(column) + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
}
function details(data) {
  return '<dl class="details">' + data.map(([key,value]) => '<div><dt>' + esc(key) + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>';
}
function stat(name, value, path) {
  const tag = path ? 'a' : 'div';
  return '<' + tag + ' class="stat"' + (path ? ' href="#' + esc(path) + '"' : '') + '><strong>' + esc(value) + '</strong><small>' + esc(name) + '</small></' + tag + '>';
}
function button(action, name, target = '', style = '') {
  return '<button type="button" data-action="' + esc(action) + '" data-target="' + esc(target) + '" class="' + esc(style) + '">' + esc(name) + '</button>';
}
function filters(r, options) {
  return '<form id="filters" class="filters" role="search"><input name="q" type="search" aria-label="Buscar registros" placeholder="Buscar por nome, e-mail ou ID" maxlength="120" value="' + esc(r.q) + '">' +
    (options.length ? '<select name="filter" aria-label="Filtrar situação">' + options.map(([key,name]) => '<option value="' + key + '"' + (r.filter === key ? ' selected' : '') + '>' + name + '</option>').join('') + '</select>' : '') +
    '<button>Buscar</button></form>';
}
function paginate(r, count) {
  const href = page => linkFor(r.view, { q:r.q,filter:r.filter,page });
  return '<nav class="pagination" aria-label="Paginação">' + (r.page ? navLink(href(r.page - 1), '← Anterior') : '<span></span>') +
    '<small>Página ' + (r.page + 1) + '</small>' + (count === 25 ? navLink(href(r.page + 1), 'Próxima →') : '<span></span>') + '</nav>';
}
function status(access) {
  return badge(access.source, access.source === 'suspended' ? 'bad' : access.source === 'on_demand_or_none' ? '' : 'ok');
}
function usage(c) {
  const bytes = c.storage.measurement?.bytes ?? (c.storage.scanned_at ? c.storage.bytes : null);
  const cap = c.access.storage_limit;
  const ratio = cap > 0 && bytes != null ? Math.min(100, (bytes / cap) * 100) : null;
  return esc(gb(bytes) + (cap == null ? '' : ' / ' + gb(cap))) +
    (ratio == null ? '' : '<progress value="' + ratio + '" max="100" aria-label="Percentual de armazenamento usado"></progress>');
}
function auditTable(rows, full = false) {
  const entry = a => a == null ? '—' : esc(JSON.stringify(a));
  return table(['Data','Operador','Ação','Motivo',...(full ? ['Registro','Alteração'] : [])], rows.map(row => [
    esc(date(row.created_at)),esc(row.actor),esc(label(row.action)),esc(row.reason),
    ...(full ? [esc(row.target),'<details><summary>Antes e depois</summary><p>' + entry(row.before_state) + '</p><p>' + entry(row.after_state) + '</p></details>'] : []),
  ]), 'Nenhuma ação registrada.');
}

async function overview() {
  const d = await api('dashboard');
  return header('Visão geral', 'Acompanhe cadastros, acesso e cobrança das clínicas.') + '<div class="kpis">' +
    stat('Clínicas', d.clinics, 'clinics') + stat('Usuários · últimos 7 dias', d.new_users, 'users') +
    stat('Sem clínica vinculada', d.onboarding, 'users?filter=unlinked') + stat('Assinaturas ativas', d.subscriptions, 'clinics?filter=subscription') +
    stat('Testes vencem em 7 dias', d.trials_ending, 'benefits?filter=ending') + stat('Cortesias vigentes', d.courtesies, 'benefits?filter=courtesy') +
    stat('Falhas de cobrança', d.payment_issues, 'clinics?filter=payment') + stat('Clínicas com inventário R2 confirmado', d.scanned_clinics, 'storage') +
    stat('Testes convertidos', d.converted_trials) + stat('Clínicas conferidas com cota ≥ 85%', d.scanned_clinics > 0 ? d.near_storage_limit : 'A conferir','storage') +
    '</div>' + panel('Cadastros recentes', table(['Usuário','Cadastro'], d.recent.map(user => [navLink('users?q=' + encodeURIComponent(user.id),user.email),esc(date(user.created_at))])));
}

async function localOverview() {
  const { overview: d } = await api('dashboard');
  if (!d) return header('Visão geral', 'Nenhum resumo do ExoHG disponível neste computador.');
  const source = 'Consulta ao ExoHG em ' + date(d.captured_at) + '. Alterações operacionais exigem conexão administrativa ativa.';
  return header('Visão geral', source) + '<div class="kpis">' +
    stat('Clínicas', d.clinics, 'clinics') + stat('Usuários cadastrados', d.users, 'users') + stat('Pacientes ativos', d.active_patients, 'clinics') +
    stat('Assinaturas ativas', d.subscriptions, 'plans') + stat('Testes vigentes', d.trials, 'benefits?filter=trial') +
    stat('Cortesias vigentes', d.courtesies, 'benefits?filter=courtesy') +
    '</div>' + panel('Armazenamento R2', (d.r2 ? details([
      ['Clínicas medidas diretamente no R2', d.r2.clinics], ['Consumo das clínicas medidas', gb(d.r2.bytes)],
      ['Data da medição', date(d.r2.at)],
    ]) : '<p>Consumo a conferir.</p>') + navLink('storage','Ver consumo por clínica'));
}

async function clinics(r) {
  const storage = r.view === 'storage';
  const benefits = r.view === 'benefits';
  const page = await api(storage ? 'storage' : 'clinics', { query:{ q:r.q, filter:r.filter, page:r.page } });
  const options = [['','Todas as situações'],['subscription','Assinatura ativa'],['trial','Teste gratuito'],['ending','Testes vencem em 7 dias'],['courtesy','Cortesia'],['payment','Falhas de cobrança']];
  const title = storage ? 'Armazenamento R2' : benefits ? 'Testes e cortesias' : 'Clínicas';
  const subtitle = storage ? 'Consumo por clínica após conferência no Cloudflare R2.' : benefits ?
    (identity.local ? 'Consulte a vigência e os limites dos benefícios de cada clínica.' : 'Escolha a clínica para conceder, estender ou revogar um benefício.') :
    'Encontre a ficha e veja os limites e o acesso de cada clínica.';
  return header(title,subtitle,r.view === 'clinics' && can('admin') ? button('export_clinics','Exportar página') : '') +
    filters(r,options) + panel('Clínicas', table(['Clínica','Acesso','Pacientes ativos','Armazenamento', storage ? 'Última conferência' : 'Vigência'],
      page.map(c => [
        navLink('clinic/' + c.id + (storage ? '/storage' : benefits ? '/benefits' : ''),c.name) + '<small>' + esc(c.owner_email) + '</small>',
        status(c.access),esc(c.active + (c.access.patient_limit == null ? '' : ' / ' + c.access.patient_limit)),usage(c),
        esc(date(storage ? c.storage.measurement?.at ?? c.storage.scanned_at : c.access.valid_until)),
      ]))) + paginate(r,page.length);
}

async function users(r) {
  const users = await api('users',{ query:{ q:r.q,filter:r.filter,page:r.page } });
  display.users = users;
  return header('Usuários','Cadastros, confirmação de e-mail e vínculo com clínicas.') +
    filters(r,[['','Todos'],['unlinked','Sem clínica']]) +
    panel('Contas',table(['Usuário','Clínica','Situação','Cadastro','Última entrada','Ações'],users.map(u => [
      '<strong>' + esc(u.full_name || u.email) + '</strong>' + (u.full_name ? '<small>' + esc(u.email) + '</small>' : ''),
      u.clinics.map(c => navLink('clinic/' + c.id,c.name)).join('<br>') || 'Sem clínica',
      badge(u.suspended ? 'Suspenso' : u.email_confirmed_at ? 'Confirmado' : 'E-mail pendente',u.suspended ? 'bad' : u.email_confirmed_at ? 'ok' : 'warn'),
      esc(date(u.created_at)),esc(date(u.last_sign_in_at)),
      can('admin support') ? button('user_actions','Gerenciar',u.id) : 'Consulta',
    ]))) + paginate(r,users.length);
}

async function clinic(r) {
  const c = await api('clinic',{ query:{ clinic:r.value } });
  display.clinic = c;
  const tab = clinicTabs.some(([key]) => key === r.tab) ? r.tab : 'summary';
  const heading = header(c.name,'Ficha da clínica',navLink('clinics','← Clínicas'));
  const tabs = '<nav class="tabs" aria-label="Ficha da clínica">' + clinicTabs.map(([key,name]) =>
    '<a href="#clinic/' + esc(c.id) + '/' + key + '" aria-current="' + (key === tab) + '">' + name + '</a>').join('') + '</nav>';
  let body = '';
  if (tab === 'summary') {
    body = '<div class="grid">' + panel('Perfil da clínica',details([
      ['E-mail',c.email],['Telefone',c.phone],['Cidade',[c.city,c.state].filter(Boolean).join(' / ') || null],
      ['CNPJ',c.cnpj],['CRO',c.cro],['Cadastrada em',date(c.created_at)],
    ])) + panel('Pacientes e casos',details([['Ativos',c.active],['Arquivados',c.archived],['Total',c.active+c.archived],['Casos',c.cases]])) + '</div>' +
      panel('Acesso operacional', status(c.access) + '<p>Vigência ' + esc(date(c.access.valid_until)) + '</p>' +
        (can('admin') ? button('clinic_status',c.access.suspended ? 'Restaurar acesso' : 'Suspender acesso') : ''));
  }
  if (tab === 'accounts') {
    body = panel('Proprietário', details([['E-mail',c.owner_email],['Identificador',c.owner_id]]) +
      '<div class="tools">' + navLink('users?q=' + encodeURIComponent(c.owner_id),'Ver conta') +
      (can('admin') ? button('owner','Solicitar transferência') : '') + '</div>');
  }
  if (tab === 'benefits') {
    const referenceTime = identity.local ? Date.parse(identity.captured_at) : Date.now();
    const existing = c.benefits.find(item => !item.revoked_at && (!item.ends_at || Date.parse(item.ends_at) > referenceTime));
    body = panel('Benefício e limites',details([['Acesso efetivo',label(c.access.source)],['Limite de ativos',c.access.patient_limit ?? 'Sem teto'],
      ['Cota de arquivos',c.access.storage_limit == null ? 'Sem teto' : gb(c.access.storage_limit)],
      ...(c.access.benefit?.unique_patient_limit ? [['Pacientes únicos usados',c.access.benefit.unique_patients + ' / ' + c.access.benefit.unique_patient_limit]] : [])]) +
      (can('admin finance') ? '<div class="tools">' + button('benefit',existing ? 'Estender ou substituir' : 'Conceder benefício','', 'primary') +
        button('limits','Ajustar limites') + (existing ? button('benefit_expire','Revogar benefício',existing.id,'danger') : '') + '</div>' : '')) +
      panel('Histórico de benefícios',table(['Benefício','Início','Vencimento','Ativos','Únicos','Cota','Situação','Motivo'],c.benefits.map(item => [
        esc(label(item.kind)),esc(date(item.starts_at)),esc(item.ends_at ? date(item.ends_at) : 'Sem prazo'),esc(item.patient_limit),
        esc(item.unique_patient_limit),esc(gb(item.storage_limit)),
        badge(item.revoked_at ? 'Revogado' : item.ends_at && Date.parse(item.ends_at) <= referenceTime ? 'Expirado' : 'Vigente'),esc(item.reason),
      ]),'Nenhum teste ou cortesia registrado.'));
  }
  if (tab === 'storage') {
    const { bytes, reserved, objects, unlinked, scanned_at: scannedAt, scanning, measurement } = c.storage;
    body = panel('Inventário R2',details([
      ['Uso confirmado',gb(measurement?.bytes ?? (scannedAt ? bytes : null))],['Cota',c.access.storage_limit == null ? 'Indefinida' : gb(c.access.storage_limit)],
      ...(measurement ? [['Objetos no R2',measurement.objects],['Medição direta no R2',date(measurement.at)]] : []),
      ['Reservado para upload',gb(reserved)],['Objetos registrados',scannedAt ? objects : 'A conferir'],
      ['Objetos sem vínculo na conferência',scannedAt ? unlinked : 'A conferir'],['Última conferência',date(scannedAt)],
    ]) + (can('admin finance') ? button('inventory',scanning ? 'Continuar conferência' : 'Conferir no R2') : '')) +
      panel('Histórico dos últimos 30 dias',table(['Dia','Armazenamento confirmado'],(c.storage_history || []).slice().reverse().map(row =>
        [esc(row.day.split('-').reverse().join('/')),esc(gb(row.bytes))]),'O histórico começa na primeira conferência.'));
  }
  if (tab === 'billing') {
    body = panel('Assinatura',details([['Plano',label(c.billing.plan)],['Situação',label(c.billing.status)],['Incluídos',c.billing.included],
      ['Adicionais',c.billing.extra],['Última fatura',label(c.billing.invoice)],['Fim do período',date(c.billing.period_end)],
      ['Renovação',c.billing.cancel_at_period_end ? 'Cancelamento agendado' : c.billing.status ? 'Conforme contrato' : '—']]) +
      '<div class="tools">' + (can('admin finance audit') ? button('invoices','Consultar faturas') : '') +
      (can('admin finance') && ['active','trialing'].includes(c.billing.status) ?
        button('stripe_preview','Simular mudança de plano') +
        button('stripe_end_preview',c.billing.cancel_at_period_end ? 'Manter renovação' : 'Agendar cancelamento') : '') + '</div>') +
      panel('On Demand',table(['Pagamento','Pago em','Retenção','Fim da vigência'],c.purchases.map(p => [
        badge(p.status),esc(date(p.paid_at)),esc(label(p.retention_status)),esc(date(p.extended_until || p.expires_at)),
      ]),'Nenhuma compra disponível.'));
  }
  if (tab === 'history') body = panel('Histórico administrativo',auditTable(c.history));
  return heading + '<div class="kpis">' + stat('Acesso atual',label(c.access.source)) +
    stat('Pacientes ativos',c.active + (c.access.patient_limit == null ? '' : ' / ' + c.access.patient_limit)) +
    stat('Armazenamento usado',gb(c.storage.measurement?.bytes ?? (c.storage.scanned_at ? c.storage.bytes : null))) + '</div>' + tabs + body;
}

async function plans() {
  const [catalog,versions] = await Promise.all([api('stripe_catalog'),api('plan_versions')]);
  display.versions = versions;
  return header('Planos e cobrança','Catálogo em uso e acesso às assinaturas das clínicas.',
    can('admin') ? button('stripe_catalog_stage','Preparar nova versão','','primary') : '') +
    panel(identity.local ? 'Catálogo configurado' : 'Catálogo',table(['Plano','Modalidade','Pacientes ativos incluídos','Mensalidade'],catalog.map(item => [
      esc(item.name),esc(item.key === 'on_demand' ? 'Por paciente' : 'Mensal'),esc(item.key === 'on_demand' ? 'Compra individual' : item.included),
      esc(item.base_amount == null ? (identity.local && item.key !== 'on_demand' ? 'Sem preço confirmado' : '—') : money(item.base_amount,item.currency)),
    ]))) +
    panel('Versões de planos',table(['Plano','Versão','Incluídos','Mensalidade','Por excedente','Situação','Ações'],versions.map(v => [
      esc(label(v.plan_key)),esc(v.label),esc(v.included),esc(money(v.base_amount,v.currency)),esc(money(v.addon_amount,v.currency)),
      badge(v.status,v.status === 'published' ? 'ok' : ''),can('admin') && v.status === 'draft' ? button('stripe_catalog_publish','Revisar publicação',v.id) : '—',
    ]),'Nenhuma versão nova registrada.')) + panel('Assinaturas',navLink('clinics?filter=subscription','Abrir clínicas com assinatura ativa'));
}

async function health() {
  const items = await api('health');
  return header('Operação','Eventos de cobrança, retenção e reservas de upload que exigem acompanhamento.') +
    '<div class="kpis">' + stat('Reservas vencidas',items.expired_uploads) + stat('Lotes de retenção abertos',items.retention.length) + '</div>' +
    panel('Eventos de cobrança',table(['Evento','Situação','Tentativas','Data','Código'],items.webhooks.map(x => [
      esc(x.event_type),badge(x.status,'warn'),esc(x.attempts),esc(date(x.created_at)),esc(x.last_error_code),
    ]),'Nenhum evento pendente.')) +
    panel('Retenção em andamento',table(['Clínica','Iniciada em'],items.retention.map(x => [
      navLink('clinic/' + x.clinic_id + '/storage',x.name),esc(date(x.claimed_at)),
    ]),'Nenhum lote em andamento.'));
}

async function staff() {
  const data = await api('staff');
  display.staff = data;
  return header('Equipe interna','Papéis administrativos e aprovações pendentes.',can('admin') ? button('staff_request','Solicitar alteração','','primary') : '') +
    panel('Operadores',table(['E-mail','Papel','Situação','Ações'],data.members.map((member,i) => [
      esc(member.email),esc(roleLabel[member.role]),badge(member.active ? 'Ativo' : 'Desativado',member.active ? 'ok' : 'bad'),
      can('admin') ? button('staff_request','Editar',String(i)) : 'Consulta',
    ]),'Nenhum operador registrado.')) + panel('Aprovações',table(['Alteração','Solicitação','Motivo','Ação'],data.requests.map(item => [
      esc(({staff:'Equipe',owner:'Proprietário',email:'E-mail'})[item.kind]) + '<small>' +
        esc(item.payload?.email || item.payload?.new_email || item.payload?.user_id) + '</small>',
      esc(date(item.created_at)),esc(item.reason),can('admin') ? button('approve_change','Revisar',item.id) : 'Consulta',
    ]),'Nenhuma aprovação pendente.'));
}

async function render() {
  const id = ++renderId;
  const r = route();
  display = { route:r };
  navigation.innerHTML = nav.filter(([, , , roles]) => identity.local || !roles || can(roles)).map(([key,icon,title]) =>
    '<a href="#' + key + '" aria-current="' + (key === (r.view === 'clinic' ? 'clinics' : r.view) ? 'page' : 'false') + '">' +
    '<span aria-hidden="true">' + icon + '</span>' + title + '</a>').join('');
  screen.setAttribute('aria-busy','true');
  screen.innerHTML = '<p>Carregando…</p>';
  try {
    const views = { overview: identity.local ? localOverview : overview, clinics, users, clinic, plans, storage:clinics, benefits:clinics, health, staff,
      audit: async routeData => {
        const rows = await api('audit',{ query:{ page:routeData.page } });
        return header('Auditoria','Histórico de ações administrativas.') + panel('Ações',auditTable(rows,!identity.local)) + paginate(routeData, rows.length);
      } };
    const view = Object.hasOwn(views,r.view) ? views[r.view] : views.overview;
    const html = await view(r);
    if (id === renderId) screen.innerHTML = html;
  } catch (error) {
    if (id === renderId) {
      if (error.code === 'login_required') showOperatorLogin({ email: error.email, local: error.local });
      else screen.innerHTML = header('Dados indisponíveis',error.message) + button('refresh','Tentar novamente');
    }
  } finally {
    if (id === renderId) screen.setAttribute('aria-busy','false');
  }
}

function input(type, name, value = '', attributes = '') {
  return '<input type="' + type + '" name="' + name + '" value="' + esc(value) + '" ' + attributes + '>';
}
function select(name, options, selected = '') {
  return '<select name="' + name + '">' + options.map(([key,value]) => '<option value="' + esc(key) + '"' +
    (key === selected ? ' selected' : '') + '>' + esc(value) + '</option>').join('') + '</select>';
}
function field(label, control) { return '<label><span>' + label + '</span>' + control + '</label>'; }
function check(name, value, checked = false) {
  return '<label class="check"><input type="checkbox" name="' + name + '"' + (checked ? ' checked' : '') + '> ' + value + '</label>';
}
function reasonField() {
  return field('Motivo', '<textarea name="reason" minlength="5" maxlength="500" rows="2" required></textarea>');
}
function dialog(title, subtitle, controls, action, submit = 'Confirmar') {
  activeAction = action;
  content.innerHTML = '<h2 id="action-title">' + esc(title) + '</h2><p>' + esc(subtitle) + '</p><div class="fields">' + controls +
    '</div><p id="form-error" class="error" role="alert"></p><div class="actions">' + button('dismiss',action ? 'Cancelar' : 'Fechar') +
    (action ? '<button class="primary">' + esc(submit) + '</button>' : '') + '</div>';
  if (!modal.open) {
    modalOrigin = document.activeElement;
    modal.showModal();
  }
}
function userActions(u) {
  const subtitle = u.email + ' · ' + (u.suspended ? 'Conta suspensa' : 'Conta disponível');
  dialog('Gerenciar conta',subtitle,
    '<div class="tools">' + button('recovery',u.email_confirmed_at ? 'Enviar redefinição de senha' : 'Reenviar confirmação',u.id) +
    button('revocation','Revogar sessões',u.id) +
    (can('admin') ? button('user_status',u.suspended ? 'Restaurar conta' : 'Suspender conta',u.id) + button('email','Solicitar troca de e-mail',u.id) : '') +
    '</div>',null);
}
function numberField(name, title, value, max, min = 0, step = 1) {
  return field(title,input('number',name,value ?? '', 'min="' + min + '" max="' + max + '" step="' + step + '"'));
}
async function activate(name,target) {
  const c = display.clinic;
  const user = display.users?.find(item => item.id === target);
  try {
    if (name === 'dismiss') { modal.close(); return; }
    if (name === 'refresh') { await render(); return; }
    if (name === 'user_actions' && user) { userActions(user); return; }
    if (name === 'inventory') {
      toast('Conferindo objetos do R2…');
      for (let page = 0; page < 30; page += 1) {
        const result = await api('inventory',{ data:{ clinicId:c.id } });
        if (result.done) { toast('Conferência concluída. As métricas foram atualizadas.'); await render(); return; }
      }
      toast('Conferência parcial salva. Use Continuar conferência para processar as páginas restantes.');
      await render();
      return;
    }
    if (name === 'invoices') {
      dialog('Faturas',c.name,'<p>Carregando…</p>',null);
      const rows = await api('stripe_invoices',{ query:{ clinic:c.id } });
      if (!modal.open) return;
      dialog('Faturas',c.name,table(['Número','Situação','Valor','Pago','Emissão'],rows.map(row => [
        esc(row.number),badge(row.status),esc(money(row.amount,row.currency)),esc(money(row.paid,row.currency)),esc(date(row.created * 1000)),
      ]),'Nenhuma fatura disponível.'),null);
      return;
    }
    if (name === 'benefit') {
      const current = c.benefits.find(b => !b.revoked_at && (!b.ends_at || Date.parse(b.ends_at) > Date.now()));
      const remaining = current?.ends_at ? Math.max(1,Math.ceil((Date.parse(current.ends_at) - Date.now())/86400000)) : 14;
      dialog('Conceder benefício',c.name + ' · ' + c.active + ' pacientes ativos · ' + gb(c.storage.bytes),
        field('Tipo',select('kind',[['trial','Teste gratuito'],['courtesy','Cortesia']],current?.kind)) +
        numberField('days',can('admin') ? 'Dias a partir de hoje (em branco para cortesia sem prazo)' : 'Dias a partir de hoje',remaining,3650,1) +
        numberField('patientLimit','Teto de pacientes ativos',current?.patient_limit || 5,100000,1) +
        '<div id="trial-patients">' + numberField('uniquePatientLimit','Teto de pacientes únicos no teste (opcional)',
          current?.unique_patient_limit,100000,1) + '</div>' +
        numberField('storageGb','Cota em GB',current ? current.storage_limit/1e9 : 2,100000,.001,.001) +
        (current ? check('replace','Substituir o benefício vigente') : '') +
        '<p class="quote" id="benefit-preview">A concessão não altera a assinatura na Stripe.</p>' + reasonField(),
        { name, base:{ clinicId:c.id }, preview:true });
      actionForm.dispatchEvent(new Event('input'));
      return;
    }
    if (name === 'limits') {
      dialog('Ajustar limites',c.name + ' · ' + c.active + ' pacientes ativos · ' + gb(c.storage.bytes),
        numberField('patientLimit','Teto de pacientes ativos (em branco para seguir o benefício)',c.rules?.patient_limit,100000) +
        numberField('storageGb','Cota em GB (em branco para seguir o benefício)',c.rules?.storage_limit == null ? null : c.rules.storage_limit/1e9,100000,0,.001) +
        '<p class="quote">Pacientes acima do novo teto ficam cadastrados. Novas ativações exigem vaga disponível.</p>' +
        reasonField(),{ name,base:{ clinicId:c.id } });
      return;
    }
    if (name === 'benefit_expire' || name === 'clinic_status') {
      const title = name === 'benefit_expire' ? 'Revogar benefício' : c.access.suspended ? 'Restaurar acesso da clínica' : 'Suspender acesso da clínica';
      dialog(title,c.name + ' · ' + label(c.access.source),reasonField(),{
        name,base:{ clinicId:c.id,benefitId:target || undefined,suspended:!c.access.suspended },
      });
      return;
    }
    if (['recovery','revocation','user_status'].includes(name) && user) {
      const title = name === 'recovery' ? (user.email_confirmed_at ? 'Enviar redefinição de senha' : 'Reenviar confirmação') :
        name === 'revocation' ? 'Revogar sessões' : user.suspended ? 'Restaurar conta' : 'Suspender conta';
      dialog(title,user.email + (name === 'revocation' ? ' · O usuário precisará entrar novamente.' : ''),
        reasonField(),{ name,base:{ userId:user.id,resend:!user.email_confirmed_at,suspended:!user.suspended } });
      return;
    }
    if (name === 'owner' || name === 'email' && user) {
      dialog(name === 'owner' ? 'Transferir clínica' : 'Trocar e-mail da conta',
        (c?.name || user.email) + ' · Envie para aprovação de outro administrador após verificar a identidade.',
        (name === 'owner' ? field('ID do novo usuário',input('text','userId','','required maxlength="36"')) :
          field('Novo e-mail',input('email','newEmail','','required maxlength="254"'))) + reasonField(),
        { name:'request_change',base:{ kind:name,clinicId:c?.id,userId:user?.id } },'Enviar para aprovação');
      return;
    }
    if (name === 'staff_request') {
      const row = target === '' ? null : display.staff.members[Number(target)];
      dialog('Alterar acesso de operador','A identidade precisa estar autorizada no Cloudflare Access. Outro administrador aprova a alteração.',
        field('ID da identidade no Access',input('text','subject',row?.subject || '','required maxlength="200"')) +
        field('E-mail',input('email','email',row?.email || '','required maxlength="254"')) +
        field('Papel',select('role',Object.entries(roleLabel),row?.role || 'support')) +
        check('active','Operador ativo',row?.active ?? true) + reasonField(),{ name:'request_change',base:{ kind:'staff' } },'Enviar para aprovação');
      return;
    }
    if (name === 'approve_change') {
      const row = display.staff.requests.find(item => item.id === target);
      if (!row) return;
      dialog('Aprovar alteração',label(row.kind) + ' · ' + row.reason,
        details(Object.entries(row.payload).map(([key,value]) => [key,value])) + reasonField(),
        { name,base:{ requestId:target } },'Aprovar');
      return;
    }
    if (name === 'stripe_preview') {
      const plans = (await api('stripe_catalog')).filter(item => item.key !== 'on_demand' &&
        (item.key !== c.billing.plan || item.version_id && item.version_id !== c.billing.version_id));
      dialog('Simular troca de plano',c.name + ' · Plano atual ' + label(c.billing.plan),
        field('Novo plano',select('plan',plans.map(item => [item.key,item.name]))),
        { name,base:{ clinicId:c.id } },'Simular');
      return;
    }
    if (name === 'stripe_end_preview') {
      const cancel = !c.billing.cancel_at_period_end;
      const result = await api('stripe_end_preview',{ data:{ clinicId:c.id,cancel } });
      dialog(cancel ? 'Agendar cancelamento' : 'Manter renovação',
        c.name + ' · Fim do período atual em ' + date(result.periodEnd * 1000),
        '<p class="quote">' + (cancel ? 'O acesso pela assinatura vai até o fim do período atual.' :
          'A assinatura ficará programada para renovar conforme o contrato.') + '</p>' + reasonField(),
        { name:'stripe_end_apply',base:{ clinicId:c.id,cancel,quote:result.quote } });
      return;
    }
    if (name === 'stripe_catalog_stage') {
      dialog('Preparar versão do plano','Vincule dois preços ativos em BRL cadastrados na Stripe. A versão ficará em rascunho.',
        field('Plano',select('plan',[['consultorio','Consultório'],['clinica','Clínica'],['implantodontia','Implantodontia']])) +
        field('Nome exibido',input('text','label','','required minlength="2" maxlength="80"')) +
        numberField('included','Pacientes ativos incluídos',10,100000) +
        field('ID do preço mensal',input('text','basePrice','','required maxlength="100" placeholder="price_…"')) +
        field('ID do preço por excedente',input('text','addonPrice','','required maxlength="100" placeholder="price_…"')) +
        numberField('baseAmount','Mensalidade em reais',0,1000000,0,.01) +
        numberField('addonAmount','Excedente por paciente em reais',0,1000000,0,.01) +
        '<p class="quote">Os valores são conferidos novamente quando o backend Stripe estiver conectado.</p>' +
        reasonField(),{ name,base:{} },'Validar e salvar rascunho');
      return;
    }
    if (name === 'stripe_catalog_publish') {
      const version = display.versions.find(item => item.id === target);
      if (!version) return;
      dialog('Publicar versão',version.label + ' · A versão será usada nas novas contratações.',
        details([['Mensalidade',money(version.base_amount,version.currency)],['Por excedente',money(version.addon_amount,version.currency)],
          ['Pacientes incluídos',version.included]]) + reasonField(),{ name,base:{ versionId:version.id } },'Publicar versão');
      return;
    }
    if (name === 'export_clinics') {
      dialog('Exportar página de clínicas','O CSV contém os indicadores das clínicas desta página.',reasonField(),
        { name,base:{ page:display.route.page,q:display.route.q,filter:display.route.filter } },'Baixar CSV');
    }
  } catch (error) {
    if (modal.open) content.querySelector('#form-error').textContent = error.message;
    else toast(error.message,true);
  }
}

actionForm.addEventListener('input',() => {
  if (!activeAction?.preview) return;
  const f = new FormData(actionForm);
  const end = f.get('days') ? date(Date.now() + Number(f.get('days')) * 86400000) : 'Sem prazo';
  const trialPatientLimit = content.querySelector('#trial-patients');
  trialPatientLimit.hidden = f.get('kind') !== 'trial';
  trialPatientLimit.querySelector('input').disabled = trialPatientLimit.hidden;
  content.querySelector('#benefit-preview').textContent =
    label(f.get('kind')) + ' · ' + end + ' · ' + (f.get('patientLimit') || '—') + ' pacientes ativos · ' +
    (!trialPatientLimit.hidden && f.get('uniquePatientLimit') ? f.get('uniquePatientLimit') + ' pacientes únicos · ' : '') +
    (f.get('storageGb') || '—') + ' GB. A assinatura permanece com as condições atuais.';
});

actionForm.addEventListener('submit',async event => {
  event.preventDefault();
  const action = activeAction;
  if (!action) return;
  const submit = actionForm.querySelector('button[type=submit],button.primary');
  const f = new FormData(actionForm);
  const data = { ...action.base,...Object.fromEntries(f) };
  for (const key of ['days','patientLimit','uniquePatientLimit','storageGb','included','baseAmount','addonAmount']) if (f.has(key)) data[key] = f.get(key) === '' ? null : Number(f.get(key));
  if (data.kind === 'staff') data.active = f.has('active');
  if (action.name === 'benefit') data.replace = f.has('replace');
  submit.disabled = true;
  content.querySelector('#form-error').textContent = '';
  try {
    const result = await api(action.name,{ data,download:action.name === 'export_clinics' });
    if (action.name === 'stripe_preview') {
      dialog('Confirmar troca de plano','Prévia válida por 5 minutos. Confira o efeito na próxima fatura.',
        '<p class="quote">' + esc(money(result.amount,result.currency)) + ' estimados na próxima fatura.</p>' + reasonField(),
        { name:'stripe_apply',base:{ clinicId:data.clinicId,plan:data.plan,quote:result.quote } },'Confirmar mudança');
      return;
    }
    if (action.name === 'export_clinics') {
      const url = URL.createObjectURL(result);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'exoarc-clinicas.csv';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url),30000);
    }
    modal.close();
    toast(['stripe_apply','stripe_end_apply'].includes(action.name) ? 'Alteração enviada. Aguarde a confirmação da Stripe.' :
      action.name === 'request_change' ? 'Solicitação registrada e aguardando outro administrador.' : 'Operação concluída e registrada.');
    await render();
  } catch (error) {
    if (modal.open) {
      const message = content.querySelector('#form-error');
      message.textContent = error.message;
      if (error.code === 'reauth_required') {
        const link = document.createElement('a');
        link.href = '/cdn-cgi/access/logout?returnTo=' + encodeURIComponent(new URL('.', location.href).href);
        link.textContent = 'Renovar sessão';
        message.append(' ',link);
      }
    }
  } finally {
    submit.disabled = false;
  }
});

modal.addEventListener('cancel',event => {
  if (actionForm.querySelector('button.primary:disabled')) event.preventDefault();
});
modal.addEventListener('close',() => { activeAction = null; modalOrigin?.focus(); });
document.addEventListener('click',event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  if (modal.open && actionForm.querySelector('button.primary:disabled')) return;
  if (button.disabled) return;
  button.disabled = true;
  activate(button.dataset.action,button.dataset.target).finally(() => { button.disabled = false; });
});
screen.addEventListener('submit',event => {
  if (event.target.id === 'operator-login') {
    event.preventDefault();
    void authenticateOperator(event.target);
    return;
  }
  if (event.target.id !== 'filters') return;
  event.preventDefault();
  const f = new FormData(event.target);
  const hash = '#' + linkFor(route().view,{ q:f.get('q'),filter:f.get('filter') });
  if (hash === location.hash) render();
  else location.hash = hash;
});
window.addEventListener('hashchange',() => { if (identity && location.hash !== '#content') render(); });

function setAuthenticated(allowed) {
  shell.dataset.authenticated = String(allowed);
  shell.querySelector('.sidebar').hidden = !allowed;
  document.querySelector('#operator-exit').hidden = !allowed;
}

function clearOperatorView() {
  identity = null;
  renderId += 1;
  display = {};
  activeAction = undefined;
  if (modal.open) modal.close();
  navigation.replaceChildren();
  document.querySelector('#operator').replaceChildren();
  document.querySelector('#environment').textContent = 'Acesso interno';
  screen.setAttribute('aria-busy','false');
  setAuthenticated(false);
}

function showOperatorLogin({ email = '', local = false, unavailableMessage } = {}) {
  clearOperatorView();
  if (unavailableMessage) {
    screen.innerHTML = '<div class="login-panel">' + header('Entrar em Operações','Acesso administrativo do ExoArc') +
      panel('Configuração local', '<p>' + esc(unavailableMessage) + '</p>') + '</div>';
    return;
  }
  const subtitle = local ? 'Entre com sua credencial administrativa deste computador.' : 'Use a senha cadastrada no ExoHG para continuar.';
  screen.innerHTML = '<div class="login-panel">' + header('Entrar em Operações',subtitle) +
    '<form id="operator-login" class="panel" data-local="' + local + '"><div class="fields">' +
    field('E-mail',input('email','email',email,local ? 'required maxlength="254" autocomplete="username"' : 'readonly autocomplete="username"')) +
    field('Senha',input('password','password','','required maxlength="256" autocomplete="current-password"')) +
    '</div><p class="error" id="operator-login-error" role="alert"></p><button class="primary">Entrar</button></form></div>';
  screen.querySelector(local ? 'input[name=email]' : 'input[name=password]').focus();
}

async function authenticateOperator(form) {
  const password = form.elements.password;
  const submit = form.querySelector('button');
  const error = form.querySelector('#operator-login-error');
  submit.disabled = true;
  error.textContent = '';
  try {
    const data = { password:password.value };
    if (form.dataset.local === 'true') data.email = form.elements.email.value;
    await api('login',{ data });
    password.value = '';
    await initialize();
  } catch (problem) {
    error.textContent = problem.message;
    password.select();
  } finally {
    submit.disabled = false;
  }
}

async function initialize() {
  try {
    identity = await api('identity');
    document.querySelector('#operator').innerHTML = '<strong>' + esc(roleLabel[identity.role]) + '</strong><small>' + esc(identity.email) + '</small>';
    document.querySelector('#environment').textContent = identity.local ?
      (identity.remote_live ? 'Local · ExoHG ao vivo' : (identity.captured_at ? 'Consulta local · ' + date(identity.captured_at) : 'Consulta local')) : 'Acesso interno';
    setAuthenticated(true);
    await render();
  } catch (error) {
    if (error.code === 'login_required') { showOperatorLogin({ email: error.email, local: error.local }); return; }
    if (error.code === 'access_unconfigured') { showOperatorLogin({ unavailableMessage: error.message }); return; }
    clearOperatorView();
    screen.innerHTML = header('Acesso indisponível',error.message);
  }
}

document.querySelector('#operator-exit').addEventListener('click', async event => {
  event.currentTarget.disabled = true;
  try {
    await api('logout',{ data:{} });
    toast('Sessão encerrada.');
    await initialize();
  } catch (error) {
    toast(error.message,true);
  } finally {
    document.querySelector('#operator-exit').disabled = false;
  }
});
await initialize();
