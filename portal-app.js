import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, EXO_R2_API_URL } from './portal-config.generated.js';

const root = document.querySelector('#portalApp');
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
});

const state = {
  user: null,
  profile: null,
  clinic: null,
  patients: [],
  patientCount: 0,
  cases: [],
  clinicalRecord: null,
  followUps: [],
  caseEvents: [],
  caseFiles: {},
  appointments: [],
  billing: null,
  clinicAccess: null,
  billingCatalog: [],
  onDemandPurchases: [],
  stats: { activePatients: 0, activeCases: 0, completedCases: 0 },
  page: 'overview',
  settingsTab: 'system',
  authMode: 'login',
  selectedPatient: null,
  modal: null,
  filter: 'active',
  search: '',
  notice: '',
  noticeKind: 'success',
  error: '',
  busy: false,
  agendaOffset: 0,
  mfaFactorId: '',
  mfaQrCode: '',
  mfaSecret: '',
};

let offset = 0;
let activeWorkspaceId = '';
let workspacePromise = null;
let toastTimer;
let securityCheckPromise = null;

const esc = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'EX';
const dateLabel = (value) => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(new Date(`${value.slice(0, 10)}T12:00:00`)) : 'Não informado';
const dateTimeLabel = (value) => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Não informado';
const statusLabel = (value) => ({ draft: 'Rascunho', planning: 'Em planejamento', review: 'Em revisão', completed: 'Concluído', archived: 'Arquivado' })[value] || value;
const productionStages = { intake: 'Entrada', information_needed: 'Aguardando informações', scan_review: 'Conferência dos arquivos', planning: 'Planejamento', design: 'Desenho da prótese', approval: 'Aprovação', manufacturing: 'Fabricação', quality_check: 'Controle de qualidade', ready: 'Pronto para entrega', delivered: 'Entregue', rework: 'Ajuste / retrabalho', closed: 'Encerrado' };
const appointmentTypes = { consultation: 'Consulta', surgery: 'Cirurgia', prosthesis: 'Prótese', follow_up: 'Retorno', evaluation: 'Avaliação', other: 'Outro' };
const appointmentStatuses = { scheduled: 'Agendado', confirmed: 'Confirmado', arrived: 'Paciente chegou', completed: 'Concluído', no_show: 'Faltou', canceled: 'Cancelado' };
const approvalLabels = { pending: 'Aguardando aprovação', approved: 'Aprovado', changes_requested: 'Ajustes solicitados' };
const phoneLabel = (value) => value || 'Não informado';
const patientDisplayName = (patient) => patient?.preferred_name || patient?.full_name || 'Paciente';
const caseEventDetails = (event) => event.event_type === 'production_stage_changed' ? String(event.details || '').split(' → ').map((value) => productionStages[value] || approvalLabels[value] || value).join(' → ') : event.details;

function brand() {
  return `<a class="brand" href="./portal.html" aria-label="Exo Arc — central"><img class="brand-logo" src="./assets/exo-arc-logo-transparente.png" alt="Exo Arc"></a>`;
}

function themeToggle() {
  return '<button class="button-quiet theme-toggle" data-theme-toggle type="button"></button>';
}

function setMessage(message, kind = 'success') {
  state.notice = message;
  state.noticeKind = kind;
  render();
}

function showToast(message) {
  clearTimeout(toastTimer);
  const existing = document.querySelector('.toast');
  existing?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  document.body.append(toast);
  toastTimer = setTimeout(() => toast.remove(), 4500);
}

function authView() {
  const mode = state.authMode;
  const isLogin = mode === 'login';
  const isSignup = mode === 'signup';
  const isRecover = mode === 'recover';
  const isReset = mode === 'reset';
  const title = isLogin ? 'Acesse sua clínica' : isSignup ? 'Crie seu acesso' : isRecover ? 'Recuperar acesso' : 'Defina uma nova senha';
  const description = isLogin ? 'Entre com seu e-mail profissional e senha.' : isSignup ? 'Cadastre seu acesso para organizar sua clínica.' : isRecover ? 'Enviaremos um link para redefinir sua senha.' : 'Escolha uma senha nova para sua conta.';
  const emailField = !isReset ? `<div class="field"><label for="authEmail">E-mail profissional</label><input id="authEmail" name="email" type="email" autocomplete="email" placeholder="voce@clinica.com.br" required></div>` : '';
  const passwordField = (id, name, label, autocomplete) => `<div class="field"><label for="${id}">${label}</label><div class="password-wrap"><input id="${id}" name="${name}" type="password" autocomplete="${autocomplete}" minlength="8" required><button class="password-toggle" type="button" data-action="toggle-password" aria-controls="${id}">Mostrar</button></div></div>`;
  let fields = emailField;
  if (isLogin) fields += passwordField('authPassword', 'password', 'Senha', 'current-password');
  if (isSignup) fields += passwordField('authPassword', 'password', 'Crie uma senha', 'new-password') + passwordField('authPasswordConfirm', 'passwordConfirm', 'Confirme a senha', 'new-password');
  if (isReset) fields = passwordField('newPassword', 'password', 'Nova senha', 'new-password') + passwordField('newPasswordConfirm', 'passwordConfirm', 'Confirme a nova senha', 'new-password');

  const modeLink = !isRecover && !isReset ? `<p class="auth-mode-switch">${isLogin ? 'Primeiro acesso?' : 'Já tem uma conta?'} <button type="button" data-action="auth-mode" data-mode="${isLogin ? 'signup' : 'login'}">${isLogin ? 'Criar conta' : 'Entrar'}</button></p>` : '';
  const extra = isLogin ? `<div class="auth-links"><button class="text-link" type="button" data-action="auth-mode" data-mode="recover">Esqueci minha senha</button></div>` : isRecover ? `<div class="auth-links"><button class="text-link" type="button" data-action="auth-mode" data-mode="login">Voltar ao login</button></div>` : isReset ? '' : `<p class="form-help">Use pelo menos 8 caracteres. Evite reutilizar a senha de outro serviço.</p>`;
  const cta = isLogin ? 'Entrar na central' : isSignup ? 'Criar conta' : isRecover ? 'Enviar link de recuperação' : 'Salvar nova senha';
  const message = state.notice ? `<p class="form-message" data-kind="${esc(state.noticeKind)}" role="status">${esc(state.notice)}</p>` : '';
  const legalLinks = `<nav class="auth-legal-links" aria-label="Documentos legais"><a href="./termos-de-uso.html" target="_blank" rel="noopener">Termos de uso e limites</a><a href="./politica-de-privacidade.html" target="_blank" rel="noopener">Política de privacidade</a></nav>`;

  return `<main class="auth-shell"><div class="auth-theme-toggle">${themeToggle()}</div>
    <section class="auth-panel"><div class="auth-card"><div class="form-brand">${brand()}</div><h1>${title}</h1><p class="intro">${description}</p><form data-form="auth" data-mode="${mode}" novalidate>${fields}<button class="button-primary full" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Aguarde…' : cta}</button></form>${message}${modeLink}${extra}${legalLinks}<p class="privacy-line">${isLogin ? 'Acesso à central da sua clínica.' : isSignup ? 'Ao criar sua conta, você poderá cadastrar a clínica e gerenciar os pacientes.' : 'Use este acesso para continuar no Exo Implant CAD.'}</p></div></section>
  </main>`;
}

function mfaView() {
  const setup = state.authMode === 'mfa-setup';
  const error = state.authMode === 'mfa-error';
  const setupGuide = setup && state.mfaQrCode ? `<div class="mfa-setup-layout" aria-label="Etapas para configurar a autenticação">
    <div class="mfa-qr"><div class="mfa-step-title"><span>01</span><strong>Escaneie o código</strong></div><img src="${esc(state.mfaQrCode)}" alt="QR code para configurar o aplicativo autenticador"><span>Use Google Authenticator, 1Password, Microsoft Authenticator ou outro app compatível.</span></div>
    <div class="mfa-setup-copy"><p class="mfa-step-title"><span>02</span><strong>Confirme sua conta</strong></p><p>Abra o aplicativo autenticador, adicione uma conta e leia o QR code ao lado. Em seguida, informe abaixo o código de seis dígitos exibido no aplicativo.</p><details class="mfa-secret"><summary>Configurar sem QR code</summary><p>Digite esta chave no aplicativo autenticador:</p><code>${esc(state.mfaSecret)}</code></details></div>
  </div>` : '';
  return `<main class="auth-shell"><div class="auth-theme-toggle">${themeToggle()}</div><section class="auth-panel auth-panel-mfa ${setup ? 'is-setup' : 'is-compact'}"><div class="auth-card mfa-card"><div class="form-brand">${brand()}</div><p class="eyebrow">${error ? 'ACESSO PROTEGIDO' : 'SEGURANÇA DA CONTA'}</p><h1>${error ? 'Não foi possível confirmar sua segurança' : setup ? 'Ative a verificação em duas etapas' : 'Confirme seu acesso'}</h1><p class="intro">${error ? 'O acesso aos dados da clínica permanece bloqueado. Saia da conta e tente novamente mais tarde.' : setup ? 'Configure seu aplicativo autenticador e valide o primeiro código para proteger sua conta.' : 'Digite o código de seis dígitos do aplicativo autenticador para continuar.'}</p>${setupGuide}${!error ? `<form data-form="mfa" data-mode="${setup ? 'setup' : 'challenge'}" novalidate><div class="field"><label for="mfaCode">${setup ? 'Código de confirmação' : 'Código de verificação'}</label><input id="mfaCode" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" placeholder="000000" required></div><p class="form-message" data-form-message role="status"></p><button class="button-primary full" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Verificando…' : setup ? 'Confirmar e proteger conta' : 'Verificar código'}</button></form>` : ''}<button class="text-link mfa-signout" type="button" data-action="signout">Sair da conta</button></div></section></main>`;
}

function onboardingView() {
  return `<main class="onboarding-wrap"><div class="auth-theme-toggle">${themeToggle()}</div><section class="onboarding-card">${brand()}<div class="step-indicator" aria-label="Etapa 1 de 2"><span class="active"></span><span></span></div><h1>Configure sua clínica</h1><p>Informe os dados de identificação do profissional e da clínica.</p>${state.error ? `<div class="notice" role="alert"><span>!</span><span>${esc(state.error)}</span></div>` : ''}
    <form data-form="onboarding" novalidate><div class="form-grid"><div class="field span-2"><label for="professionalName">Seu nome</label><input id="professionalName" name="fullName" autocomplete="name" maxlength="160" value="${esc(state.profile?.full_name || '')}" required></div><div class="field span-2"><label for="clinicName">Nome da clínica</label><input id="clinicName" name="clinicName" autocomplete="organization" maxlength="160" value="${esc(state.clinic?.name || '')}" required></div></div><p class="form-help">A conta será proprietária desta clínica. O compartilhamento com outros profissionais poderá ser configurado quando as regras da equipe forem definidas.</p><p class="form-message" data-form-message role="status"></p><div class="onboarding-actions"><span class="form-help" style="margin:0">Etapa 1 · Perfil e clínica</span><button class="button-primary" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Salvando…' : 'Continuar para a central'}</button></div></form></section></main>`;
}

function uiIcon(name) {
  const shapes = {
    home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    patients: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20v-1.1a6 6 0 0 1 12 0V20zM16 5.2a3.2 3.2 0 0 1 0 6.1M18 14.5a5 5 0 0 1 3 4.4V20h-3"/>',
    clinic: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 8h6M12 5v6M8 15h2m4 0h2m-8 3h2m4 0h2"/>',
    cases: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M9 5V3h6v2M8 10h8M8 14h8M8 18h5"/>',
    billing: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/>',
    complete: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.7-1.4-2.4 1.4-1.1a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.7 1.4 2.4-1.4 1.1a8 8 0 0 1 0 2Z"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name] || ''}</svg>`;
}

function filteredPatients() {
  const query = state.search.trim().toLocaleLowerCase('pt-BR');
  return state.patients.filter((patient) => {
    if (state.filter === 'active' && patient.status !== 'active') return false;
    if (state.filter === 'archived' && patient.status !== 'archived') return false;
    if (!query) return true;
    return `${patient.full_name} ${patient.preferred_name || ''} ${patient.record_code || ''} ${patient.phone || ''}`.toLocaleLowerCase('pt-BR').includes(query);
  });
}

function patientRows() {
  const rows = filteredPatients();
  if (!rows.length) {
    const hasPatients = state.patients.length > 0;
    return `<tr><td colspan="6"><div class="empty-state"><span class="empty-symbol">${hasPatients ? uiIcon('patients') : uiIcon('cases')}</span><h3>${hasPatients ? 'Nenhum paciente encontrado' : 'Sua central começa por aqui'}</h3><p>${hasPatients ? 'Tente outro nome ou código, ou mude o filtro.' : 'Cadastre o primeiro paciente para iniciar o acompanhamento de casos e planejamentos.'}</p></div></td></tr>`;
  }
  return rows.map((patient) => {
    const activeCases = state.cases.filter((item) => item.patient_id === patient.id && item.status !== 'archived' && item.status !== 'completed').length;
    const allCases = state.cases.filter((item) => item.patient_id === patient.id).length;
    return `<tr><td><div class="patient-cell"><span class="avatar">${esc(initials(patientDisplayName(patient)))}</span><button type="button" class="table-link patient-name" data-action="open-patient" data-id="${esc(patient.id)}"><strong>${esc(patientDisplayName(patient))}</strong><span>${patient.preferred_name ? `${esc(patient.full_name)} · ` : ''}${esc(patient.record_code || 'Sem código interno')}</span></button></div></td><td>${esc(phoneLabel(patient.phone))}</td><td>${allCases ? `${activeCases} ativo${activeCases === 1 ? '' : 's'} · ${allCases} total` : 'Nenhum caso'}</td><td><span class="status-pill ${patient.status === 'archived' ? 'archived' : ''}">${patient.status === 'archived' ? 'Arquivado' : 'Ativo'}</span></td><td>${dateLabel(patient.updated_at || patient.created_at)}</td><td><button class="button-secondary patient-editor-link" type="button" data-action="open-exoarc" data-id="${esc(patient.id)}" aria-label="Abrir ExoArc para ${esc(patientDisplayName(patient))}">Abrir ExoArc</button></td></tr>`;
  }).join('');
}

function patientTableSection() {
  const filteredCount = filteredPatients().length;
  return `<section class="surface-card patient-list-card"><div class="surface-heading"><div><h2>Lista de pacientes</h2><p>Pesquise pelo nome, código interno ou telefone.</p></div><div class="table-tools"><label class="search-wrap"><span class="sr-only">Buscar pacientes</span><input data-search type="search" placeholder="Buscar paciente" value="${esc(state.search)}"></label></div></div><div class="patient-list-controls"><div class="table-tools patient-filters"><button class="button-quiet" type="button" data-action="patient-filter" data-filter="active" aria-pressed="${state.filter === 'active'}">Ativos</button><button class="button-quiet" type="button" data-action="patient-filter" data-filter="all" aria-pressed="${state.filter === 'all'}">Todos</button><button class="button-quiet" type="button" data-action="patient-filter" data-filter="archived" aria-pressed="${state.filter === 'archived'}">Arquivados</button></div><span class="form-help" style="margin:0">${rowsCountText(filteredCount)}${state.patientCount > state.patients.length ? ` · ${state.patientCount} no total` : ''}</span></div><div class="table-scroll"><table class="patients-table"><thead><tr><th>Paciente</th><th>Telefone</th><th>Casos</th><th>Status</th><th>Atualizado</th><th>Ações</th></tr></thead><tbody>${patientRows()}</tbody></table></div>${state.patientCount > state.patients.length ? `<div class="surface-footer"><span class="form-help" style="margin:0">Mostrando ${state.patients.length} de ${state.patientCount}</span><button class="button-quiet" type="button" data-action="load-more">Carregar mais</button></div>` : ''}</section>`;
}

function recentCasesSection() {
  const recent = [...state.cases].sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at)).slice(0, 5);
  const content = recent.length ? `<div class="recent-case-list">${recent.map((item) => {
    const patient = state.patients.find((entry) => entry.id === item.patient_id);
    const arch = ({ upper: 'Arcada superior', lower: 'Arcada inferior', both: 'Ambas as arcadas' })[item.arch] || item.arch;
    return `<article class="recent-case-row"><div class="recent-case-copy"><strong>${esc(item.title)}</strong><span>${patient ? `<button class="table-link" type="button" data-action="open-patient" data-id="${esc(patient.id)}">${esc(patient.full_name)}</button>` : 'Paciente'} · ${esc(arch)}</span></div><span class="status-pill ${item.status === 'archived' ? 'archived' : ''}">${esc(statusLabel(item.status))}</span><time datetime="${esc(item.updated_at || item.created_at)}">${dateLabel(item.updated_at || item.created_at)}</time></article>`;
  }).join('')}</div>` : `<div class="empty-state recent-empty"><span class="empty-symbol" aria-hidden="true">${uiIcon('cases')}</span><h3>Nenhum caso iniciado</h3><p>Abra um paciente para registrar o caso e começar o planejamento.</p><button class="button-quiet" type="button" data-action="navigate" data-page="patients">Ver pacientes</button></div>`;
  return `<section class="surface-card recent-cases-card"><div class="surface-heading"><div><h2>Casos recentes</h2><p>Acompanhe os planejamentos mais recentes da clínica.</p></div><button class="button-quiet" type="button" data-action="navigate" data-page="patients">Pacientes</button></div>${content}</section>`;
}

function upcomingFollowUpsSection() {
  const upcoming = [...state.followUps].filter((item) => item.status === 'planned').sort((a, b) => new Date(a.due_at) - new Date(b.due_at)).slice(0, 6);
  const content = upcoming.length ? `<ul class="followup-list dashboard-followups">${upcoming.map((item) => {
    const patient = state.patients.find((entry) => entry.id === item.patient_id);
    return `<li><div><strong>${esc(item.title)}</strong><span>${patient ? `<button class="table-link" type="button" data-action="open-patient" data-id="${esc(patient.id)}">${esc(patient.full_name)}</button>` : 'Paciente'} · ${dateLabel(item.due_at)}</span></div><span class="status-pill">Agendado</span></li>`;
  }).join('')}</ul>` : '<p class="form-help followup-empty">Não há retornos pendentes.</p>';
  return `<section class="surface-card followup-dashboard"><div class="surface-heading"><div><h2>Próximos retornos</h2><p>Agendamentos registrados nos prontuários.</p></div><button class="button-quiet" type="button" data-action="navigate" data-page="patients">Ver pacientes</button></div>${content}</section>`;
}

function nextAppointmentsSection() {
  const now = Date.now();
  const upcoming = state.appointments.filter((item) => item.status !== 'canceled' && new Date(item.starts_at).getTime() >= now).slice(0, 6);
  const content = upcoming.length ? `<ul class="followup-list dashboard-followups">${upcoming.map((item) => {
    const patient = state.patients.find((entry) => entry.id === item.patient_id);
    return `<li><div><strong>${esc(item.title)}</strong><span>${dateTimeLabel(item.starts_at)}${patient ? ` · ${esc(patientDisplayName(patient))}` : ''}</span></div><span class="status-pill">${esc(appointmentStatuses[item.status] || 'Agendado')}</span></li>`;
  }).join('')}</ul>` : '<p class="form-help followup-empty">Nenhum agendamento futuro.</p>';
  return `<section class="surface-card followup-dashboard"><div class="surface-heading"><div><h2>Próximos agendamentos</h2><p>Consultas e procedimentos cadastrados na agenda.</p></div><button class="button-quiet" type="button" data-action="navigate" data-page="agenda">Abrir agenda</button></div>${content}</section>`;
}

function clinicWeekStart(date) {
  const value = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const firstDay = Number(state.clinic?.week_starts_on ?? 1);
  value.setDate(value.getDate() - ((value.getDay() - firstDay + 7) % 7));
  return value;
}

function localDateTimeValue(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function agendaPage() {
  const monday = clinicWeekStart(new Date());
  monday.setDate(monday.getDate() + state.agendaOffset * 7);
  const sunday = new Date(monday); sunday.setDate(sunday.getDate() + 7);
  const weekItems = state.appointments.filter((item) => new Date(item.starts_at) >= monday && new Date(item.starts_at) < sunday).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const period = `${dateLabel(monday.toISOString())} – ${dateLabel(new Date(sunday.getTime() - 86400000).toISOString())}`;
  const days = Array.from({ length: 7 }, (_, index) => { const day = new Date(monday); day.setDate(day.getDate() + index); return day; });
  const agendaContent = weekItems.length ? days.map((day) => {
    const entries = weekItems.filter((item) => new Date(item.starts_at).toDateString() === day.toDateString());
    if (!entries.length) return '';
    return `<section class="agenda-day"><h2>${new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(day)}</h2><div class="agenda-events">${entries.map((item) => {
      const patient = state.patients.find((entry) => entry.id === item.patient_id);
      const relatedCase = state.cases.find((entry) => entry.id === item.case_id);
      return `<article class="agenda-event ${item.status === 'canceled' ? 'is-canceled' : ''}"><time datetime="${esc(item.starts_at)}">${new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(item.starts_at))}–${new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(item.ends_at))}</time><div class="agenda-event-copy"><strong>${esc(item.title)}</strong><span>${patient ? `<button type="button" class="table-link" data-action="open-patient" data-id="${esc(patient.id)}">${esc(patientDisplayName(patient))}</button> · ` : ''}${esc(appointmentTypes[item.appointment_type] || 'Outro')}${relatedCase ? ` · ${esc(relatedCase.title)}` : ''}${item.notes ? ` · ${esc(item.notes)}` : ''}</span></div><div class="agenda-event-actions"><label class="agenda-status"><span class="sr-only">Status de ${esc(item.title)}</span><select data-action="appointment-status" data-id="${esc(item.id)}" aria-label="Status de ${esc(item.title)}">${Object.entries(appointmentStatuses).map(([value, label]) => `<option value="${value}" ${item.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label><button class="text-link" type="button" data-action="edit-appointment" data-id="${esc(item.id)}">Editar</button></div></article>`;
    }).join('')}</div></section>`;
  }).join('') : '<div class="empty-state"><span class="empty-symbol">' + uiIcon('calendar') + '</span><h3>Agenda livre nesta semana</h3><p>Registre consultas, cirurgias, avaliações e provas protéticas em um só lugar.</p><button class="button-secondary" type="button" data-action="new-appointment">Agendar horário</button></div>';
  return `<div class="page-heading"><div><h1>Agenda</h1><p>Consultas, procedimentos e provas protéticas da clínica.</p></div><div class="page-actions"><button class="button-primary" type="button" data-action="new-appointment">＋ Novo agendamento</button></div></div>${state.notice ? `<div class="notice ${esc(state.noticeKind)}" role="status"><span>i</span><span>${esc(state.notice)}</span></div>` : ''}<section class="surface-card agenda-card"><header class="agenda-toolbar"><button class="button-quiet" type="button" data-action="agenda-shift" data-delta="-1" aria-label="Semana anterior">←</button><div><strong>${esc(period)}</strong><button class="text-link" type="button" data-action="agenda-today">Ir para esta semana</button></div><button class="button-quiet" type="button" data-action="agenda-shift" data-delta="1" aria-label="Próxima semana">→</button></header>${agendaContent}</section>`;
}

function productionPage() {
  const activeCases = state.cases.filter((item) => item.status !== 'archived' && item.status !== 'completed');
  const lanes = ['intake', 'information_needed', 'scan_review', 'planning', 'design', 'approval', 'manufacturing', 'quality_check', 'ready', 'delivered', 'rework'];
  const cards = lanes.map((stage) => {
    const items = activeCases.filter((item) => item.production_stage === stage);
    return `<section class="production-lane"><header><h2>${esc(productionStages[stage])}</h2><span>${items.length}</span></header>${items.length ? items.map((item) => {
      const patient = state.patients.find((entry) => entry.id === item.patient_id);
      const overdue = item.due_at && new Date(item.due_at) < new Date();
      return `<article class="production-card"><strong>${esc(item.title)}</strong><span>${esc(patientDisplayName(patient))} · ${esc(({ upper: 'Superior', lower: 'Inferior', both: 'Ambas' })[item.arch] || item.arch)}</span><span>${esc(item.prosthesis_type || 'Tipo não definido')}${item.tooth_positions?.length ? ` · Elementos ${esc(item.tooth_positions.join(', '))}` : ''}</span>${item.due_at ? `<time class="${overdue ? 'overdue' : ''}">Prazo ${dateTimeLabel(item.due_at)}</time>` : '<span>Sem prazo definido</span>'}<label><span class="sr-only">Mover ${esc(item.title)} para outra etapa</span><select data-action="production-stage" data-id="${esc(item.id)}" aria-label="Mover ${esc(item.title)} para outra etapa">${Object.entries(productionStages).map(([value, label]) => `<option value="${value}" ${value === stage ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label><div class="production-card-actions">${patient ? `<button type="button" class="text-link" data-action="open-patient" data-id="${esc(patient.id)}">Abrir caso</button>` : ''}<button type="button" class="text-link" data-action="edit-case" data-id="${esc(item.id)}">Editar ficha</button></div></article>`;
    }).join('') : '<p class="production-empty">Sem casos nesta etapa.</p>'}</section>`;
  }).join('');
  return `<div class="page-heading"><div><h1>Produção protética</h1><p>Acompanhe cada caso da entrada à entrega, com especificação e prazo.</p></div><div class="page-actions"><button class="button-secondary" type="button" data-action="navigate" data-page="patients">Abrir pacientes</button></div></div>${state.notice ? `<div class="notice ${esc(state.noticeKind)}" role="status"><span>i</span><span>${esc(state.notice)}</span></div>` : ''}${activeCases.length ? `<div class="production-board">${cards}</div>` : '<section class="surface-card"><div class="empty-state"><span class="empty-symbol">' + uiIcon('cases') + '</span><h3>Nenhum caso em produção</h3><p>Cadastre um caso no prontuário do paciente para acompanhar o trabalho protético.</p><button class="button-quiet" type="button" data-action="navigate" data-page="patients">Ver pacientes</button></div></section>'}`;
}

function clinicAccessNotice() {
  const access = state.clinicAccess;
  if (!access) return '';
  const label = { trial: 'Teste gratuito ativo', courtesy: 'Cortesia ativa', suspended: 'Acesso operacional suspenso' }[access.source];
  const details = [
    label,
    ['trial','courtesy'].includes(access.source) && access.valid_until ? 'Até ' + dateTimeLabel(access.valid_until) : '',
    access.patient_limit == null ? '' : state.stats.activePatients + ' de ' + access.patient_limit + ' pacientes ativos',
    access.storage_limit == null ? '' : 'Cota R2 de ' + Intl.NumberFormat('pt-BR').format(access.storage_limit / 1e9) + ' GB',
  ].filter(Boolean);
  return details.length ? '<p class="notice" role="status">' + details.map(esc).join(' · ') + '</p>' : '';
}

function billingPage() {
  const planNames = { consultorio: 'Consultório', clinica: 'Clínica', implantodontia: 'Implantodontia',
    ...Object.fromEntries(state.billingCatalog.map(plan => [plan.key,plan.label])) };
  const statusNames = { incomplete: 'Aguardando pagamento', incomplete_expired: 'Checkout expirado', trialing: 'Período de teste', active: 'Ativo', past_due: 'Pagamento pendente', canceled: 'Cancelado', unpaid: 'Em atraso', paused: 'Pausado' };
  const current = state.billing;
  const plans = [
    ['consultorio', 'Consultório', 'R$ 199,00', '10 pacientes incluídos', 'R$ 39,90 por paciente adicional/mês'],
    ['clinica', 'Clínica', 'R$ 349,00', '25 pacientes incluídos', 'R$ 29,90 por paciente adicional/mês'],
    ['implantodontia', 'Implantodontia', 'R$ 499,00', '50 pacientes incluídos', 'R$ 14,90 por paciente adicional/mês'],
  ].map(defaultPlan => {
    const version = state.billingCatalog.find(plan => plan.key === defaultPlan[0]);
    if (!version) return defaultPlan;
    const currency = new Intl.NumberFormat('pt-BR',{ style:'currency',currency:version.currency.toUpperCase() });
    return [version.key,version.label,currency.format(version.base_amount/100),version.included + ' pacientes incluídos',
      currency.format(version.addon_amount/100) + ' por paciente adicional/mês'];
  });
  const hasLiveSubscription = Boolean(current?.stripe_subscription_id && ['active', 'trialing', 'past_due', 'incomplete'].includes(current.status));
  const recurring = plans.map(([key, name, base, included, extra]) => `<article class="billing-plan ${current?.plan_key === key ? 'is-current' : ''}"><div class="billing-plan-heading"><div><h3>${name}</h3><p>${included}</p></div>${current?.plan_key === key ? '<span class="status-pill">Plano atual</span>' : ''}</div><p class="billing-price">${base}<span>/mês</span></p><p class="billing-detail">${extra}</p><button class="button-secondary" type="button" data-action="billing-plan" data-plan="${key}" ${hasLiveSubscription ? 'disabled' : ''}>${hasLiveSubscription ? current?.plan_key === key ? 'Plano atual' : 'Gerencie no portal' : 'Escolher plano'}</button></article>`).join('');
  const activePatients = state.patients.filter((patient) => patient.status === 'active');
  const demand = activePatients.length ? `<div class="billing-demand-picker"><label class="field"><span>Paciente</span><select id="billingPatient"><option value="">Selecione um paciente ativo</option>${activePatients.map((patient) => `<option value="${esc(patient.id)}">${esc(patientDisplayName(patient))}</option>`).join('')}</select></label><div class="billing-demand-actions"><button class="button-secondary" type="button" data-action="billing-on-demand">Cobrar R$ 99,90</button><button class="button-quiet" type="button" data-action="billing-retention">Manter por R$ 49,90/mês</button></div></div>` : '<p class="form-help">Cadastre um paciente ativo para iniciar uma compra On Demand.</p>';
  const purchases = state.onDemandPurchases.length ? `<div class="billing-purchase-list">${state.onDemandPurchases.slice(0, 8).map((item) => { const patient = state.patients.find((entry) => entry.id === item.patient_id); const label = item.retention_status === 'active' ? 'Retenção mensal ativa' : item.status === 'paid' ? `Arquivos até ${dateLabel(item.expires_at)}` : item.status === 'pending' ? 'Pagamento pendente' : item.status === 'refunded' ? 'Reembolsado' : item.status === 'disputed' ? 'Em contestação' : 'Expirado'; return `<div><strong>${esc(patient ? patientDisplayName(patient) : 'Paciente')}</strong><span>${esc(label)}</span>${item.retention_status === 'active' && item.stripe_retention_subscription_id ? `<button class="text-link" type="button" data-action="retention-portal" data-id="${esc(item.id)}">Gerenciar retenção</button>` : ''}</div>`; }).join('')}</div>` : '<p class="form-help">Ainda não há compras On Demand para esta clínica.</p>';
  return `<div class="page-heading"><div><h1>Cobrança</h1><p>Planos, pacientes adicionais e compras por caso.</p></div><div class="page-actions">${current?.stripe_customer_id ? '<button class="button-secondary" type="button" data-action="billing-portal">Gerenciar assinatura</button>' : ''}</div></div>${state.notice ? `<div class="notice ${esc(state.noticeKind || 'info')}" role="status"><span>i</span><span>${esc(state.notice)}</span></div>` : ''}${state.error ? `<div class="notice" role="alert"><span>!</span><span>${esc(state.error)}</span></div>` : ''}<section class="surface-card billing-current"><div><span class="billing-overline">Assinatura da clínica</span><h2>${current ? esc(planNames[current.plan_key] || 'On Demand') : 'Nenhum plano contratado'}</h2><p>${current ? `${esc(statusNames[current.status] || current.status)} · ${current.included_active_patients} pacientes incluídos${current.cancel_at_period_end ? ' · cancelamento ao fim do período' : ''}` : 'Escolha um plano mensal ou use a cobrança por paciente.'}</p></div><div class="billing-usage"><strong>${state.stats.activePatients}</strong><span>pacientes ativos</span>${current && current.plan_key !== 'on_demand' ? `<small>${Math.max(0, state.stats.activePatients - current.included_active_patients)} adicionais faturados</small>` : ''}</div></section>${clinicAccessNotice()}<section class="billing-section"><header><h2>Planos mensais</h2><p>Todos incluem as funcionalidades da central e do Exo Arc. O adicional acompanha a quantidade de pacientes ativos.</p></header><div class="billing-plan-grid">${recurring}</div></section><section class="surface-card billing-demand"><div class="surface-heading"><div><h2>On Demand</h2><p>R$ 99,90 por paciente. Arquivos e projeto ficam disponíveis por 90 dias após a confirmação do pagamento.</p></div></div>${demand}${purchases}<p class="form-help">A extensão mensal de retenção mantém os arquivos vinculados ao paciente enquanto estiver ativa.</p></section><p class="billing-tax-note">Os valores são os preços configurados na Stripe. Impostos e emissão de nota são tratados pelo contador fora da Stripe Tax.</p>`;
}

function overviewPage() {
  const { activePatients, activeCases, completedCases } = state.stats;
  const upcomingCount = state.appointments.filter((item) => item.status !== 'canceled' && new Date(item.starts_at) >= new Date() && new Date(item.starts_at) < new Date(Date.now() + 7 * 86400000)).length;
  const overdueCases = state.cases.filter((item) => item.status !== 'completed' && item.status !== 'archived' && item.due_at && new Date(item.due_at) < new Date()).length;
  return `<div class="page-heading"><div><h1>Visão geral</h1><p>Resumo da clínica ${esc(state.clinic?.name || '')}.</p></div><div class="page-actions"><button class="button-primary" type="button" data-action="new-patient">Adicionar paciente</button></div></div>
    ${state.notice ? `<div class="notice ${esc(state.noticeKind || 'info')}" role="status"><span>i</span><span>${esc(state.notice)}</span></div>` : ''}
    <dl class="clinic-summary" aria-label="Indicadores da clínica"><div><dt>Pacientes ativos</dt><dd>${activePatients}</dd><span>${state.patientCount} no cadastro</span></div><div><dt>Casos em andamento</dt><dd>${activeCases}</dd><span>Planejamentos abertos</span></div><div><dt>Agenda · próximos 7 dias</dt><dd>${upcomingCount}</dd><span>Consultas e procedimentos</span></div><div><dt>Próteses fora do prazo</dt><dd>${overdueCases}</dd><span>Casos com entrega vencida</span></div></dl>
    ${state.error ? `<div class="notice" role="alert"><span>!</span><span>${esc(state.error)}</span></div>` : ''}
    ${recentCasesSection()}${nextAppointmentsSection()}${upcomingFollowUpsSection()}`;
}

function rowsCountText(count) { return count === 1 ? '1 paciente' : `${count} pacientes`; }

function patientsPage() {
  return `<div class="page-heading"><div><h1>Pacientes</h1><p>Cadastros, casos e acompanhamento clínico.</p></div><div class="page-actions"><button class="button-primary" type="button" data-action="new-patient">Novo paciente</button></div></div>${state.notice ? `<div class="notice ${esc(state.noticeKind || 'info')}" role="status"><span>i</span><span>${esc(state.notice)}</span></div>` : ''}${state.error ? `<div class="notice" role="alert"><span>!</span><span>${esc(state.error)}</span></div>` : ''}${patientTableSection()}`;
}

function patientDetailPage() {
  const patient = state.selectedPatient;
  if (!patient) return overviewPage();
  const patientCases = state.cases.filter((item) => item.patient_id === patient.id).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const casesView = patientCases.length ? patientCases.map((item) => {
    const events = state.caseEvents.filter((event) => event.case_id === item.id);
    const files = state.caseFiles[item.id] || [];
    return `<article class="case-record"><div class="case-record-head"><div><strong>${esc(item.title)}</strong><span>${esc(({ upper: 'Arcada superior', lower: 'Arcada inferior', both: 'Ambas as arcadas' })[item.arch] || item.arch)} · ${esc(productionStages[item.production_stage] || productionStages.intake)} · atualizado ${dateLabel(item.updated_at || item.created_at)}</span></div><div class="case-head-actions"><button class="button-quiet" type="button" data-action="edit-case" data-id="${esc(item.id)}">Editar ficha</button><label class="case-status-field"><span class="sr-only">Status geral de ${esc(item.title)}</span><select data-action="case-status" data-id="${esc(item.id)}" aria-label="Status geral de ${esc(item.title)}"><option value="draft" ${item.status === 'draft' ? 'selected' : ''}>Rascunho</option><option value="planning" ${item.status === 'planning' ? 'selected' : ''}>Em planejamento</option><option value="review" ${item.status === 'review' ? 'selected' : ''}>Em revisão</option><option value="completed" ${item.status === 'completed' ? 'selected' : ''}>Concluído</option><option value="archived" ${item.status === 'archived' ? 'selected' : ''}>Arquivado</option></select></label></div></div><div class="case-prosthetic-summary">${[item.prosthesis_type, item.tooth_positions?.length ? `Elementos ${item.tooth_positions.join(', ')}` : '', item.material, item.shade ? `Cor ${item.shade}` : '', item.due_at ? `Prazo ${dateTimeLabel(item.due_at)}` : ''].filter(Boolean).map((part) => `<span>${esc(part)}</span>`).join('') || '<span>Especificação protética ainda não preenchida</span>'}</div><div class="case-file-tools"><label class="button-quiet file-picker">Anexar arquivo<input type="file" data-case-file data-case-id="${esc(item.id)}" accept=".stl,.dcm,.dicom,.pdf,.jpg,.jpeg,.png,.webp" multiple></label><span>STL, DICOM, PDF ou imagem · até 50 MB por arquivo</span></div>${files.length ? `<ul class="case-file-list">${files.map((file) => `<li><button type="button" class="text-link" data-action="download-file" data-id="${esc(item.id)}" data-asset-id="${esc(file.id)}">${esc(file.name)}</button><span class="form-help">${file.storage_status === 'pending' ? 'Envio pendente' : 'Armazenado com segurança'}</span></li>`).join('')}</ul>` : '<p class="form-help case-file-empty">Nenhum arquivo anexado.</p>'}<div class="case-timeline"><strong>Histórico</strong>${events.length ? `<ol>${events.map((event) => `<li><span>${esc(event.title)}</span><time>${dateLabel(event.created_at)}</time>${event.details ? `<p>${esc(caseEventDetails(event))}</p>` : ''}</li>`).join('')}</ol>` : '<span class="form-help">O histórico do caso aparecerá aqui.</span>'}<form data-form="case-note" data-id="${esc(item.id)}"><label class="sr-only" for="note-${esc(item.id)}">Adicionar observação ao histórico</label><input id="note-${esc(item.id)}" name="note" maxlength="2000" placeholder="Adicionar observação ao histórico"><button class="button-quiet" type="submit">Registrar</button></form></div></article>`;
  }).join('') : '<div class="empty-state"><span class="empty-symbol">＋</span><h3>Nenhum caso ainda</h3><p>Registre um caso para organizar o planejamento deste paciente.</p></div>';
  const record = state.clinicalRecord || {};
  const followups = state.followUps.filter((item) => item.patient_id === patient.id);
  const followupView = followups.length ? `<ul class="followup-list">${followups.map((item) => `<li><div><strong>${esc(item.title)}</strong><span>${dateLabel(item.due_at)}${item.note ? ` · ${esc(item.note)}` : ''}</span></div><span class="followup-actions"><span class="status-pill ${item.status === 'planned' ? '' : 'archived'}">${item.status === 'planned' ? 'Agendado' : item.status === 'completed' ? 'Concluído' : 'Cancelado'}</span>${item.status === 'planned' ? `<button class="text-link" type="button" data-action="complete-followup" data-id="${esc(item.id)}">Concluir</button><button class="text-link" type="button" data-action="cancel-followup" data-id="${esc(item.id)}">Cancelar</button>` : ''}</span></li>`).join('')}</ul>` : '<p class="form-help">Nenhum retorno agendado.</p>';
  return `<div class="page-heading"><div><button class="text-link" type="button" data-action="back-to-patients">← Voltar para pacientes</button><h1 style="margin-top:12px">${esc(patientDisplayName(patient))}</h1><p>${patient.preferred_name ? `${esc(patient.full_name)} · ` : ''}${esc(patient.record_code || 'Sem código interno')} · ${patient.status === 'active' ? 'Paciente ativo' : 'Paciente arquivado'}</p></div><div class="page-actions"><button class="button-quiet" type="button" data-action="edit-patient">Editar paciente</button>${patient.status === 'active' ? '<button class="button-quiet" type="button" data-action="archive-patient">Arquivar</button>' : '<button class="button-secondary" type="button" data-action="restore-patient">Reativar</button>'}</div></div>
  ${state.notice ? `<div class="notice ${esc(state.noticeKind || 'info')}" role="status"><span>i</span><span>${esc(state.notice)}</span></div>` : ''}
  <div class="patient-workspace"><section class="surface-card detail-panel"><div class="surface-heading case-section-heading"><div><h2>Casos e planejamentos</h2><p>Etapas, arquivos clínicos e histórico de cada caso.</p></div><div class="page-actions"><button class="button-quiet" type="button" data-action="print-report">Imprimir resumo</button><button class="button-secondary" type="button" data-action="new-case" ${patient.status === 'archived' ? 'disabled' : ''}>＋ Novo caso</button></div></div>${casesView}</section><section class="surface-card detail-panel clinical-record-panel"><div class="surface-heading case-section-heading"><div><h2>Prontuário clínico</h2><p>Informações registradas pela clínica.</p></div></div><form data-form="clinical-record"><div class="form-grid"><div class="field"><label for="clinicalHistory">Histórico médico</label><textarea id="clinicalHistory" name="medicalHistory" maxlength="8000">${esc(record.medical_history || '')}</textarea></div><div class="field"><label for="clinicalAllergies">Alergias</label><textarea id="clinicalAllergies" name="allergies" maxlength="4000">${esc(record.allergies || '')}</textarea></div><div class="field"><label for="clinicalMedications">Medicamentos em uso</label><textarea id="clinicalMedications" name="medications" maxlength="4000">${esc(record.medications || '')}</textarea></div><div class="field"><label for="clinicalNotes">Observações clínicas</label><textarea id="clinicalNotes" name="clinicalNotes" maxlength="8000">${esc(record.clinical_notes || '')}</textarea></div></div><div class="form-grid consent-row"><div class="field"><label for="consentStatus">Registro de consentimento</label><select id="consentStatus" name="consentStatus"><option value="pending" ${record.consent_status === 'pending' || !record.consent_status ? 'selected' : ''}>Pendente</option><option value="recorded" ${record.consent_status === 'recorded' ? 'selected' : ''}>Registrado</option><option value="declined" ${record.consent_status === 'declined' ? 'selected' : ''}>Recusado</option><option value="withdrawn" ${record.consent_status === 'withdrawn' ? 'selected' : ''}>Retirado</option></select><span class="form-help">Este campo é um controle interno e não substitui o documento assinado.</span></div><button class="button-primary clinical-save" type="submit">Salvar prontuário</button></div><p class="form-message" data-form-message role="status"></p></form></section><section class="surface-card detail-panel followup-panel"><div class="surface-heading case-section-heading"><div><h2>Retornos</h2><p>Acompanhamento visível nesta central.</p></div></div><form class="followup-form" data-form="followup"><div class="field"><label for="followupTitle">Motivo</label><input id="followupTitle" name="title" maxlength="160" placeholder="Ex.: retorno pós-operatório" required></div><div class="form-grid"><div class="field"><label for="followupDue">Data e hora</label><input id="followupDue" name="dueAt" type="datetime-local" required></div><div class="field"><label for="followupNote">Observação</label><input id="followupNote" name="note" maxlength="2000"></div></div><button class="button-secondary" type="submit">Agendar retorno</button><p class="form-message" data-form-message role="status"></p></form>${followupView}</section><section class="surface-card detail-panel"><h2>Dados de identificação</h2><div class="detail-list"><div class="detail-row"><span>Nome completo</span><strong>${esc(patient.full_name)}</strong></div><div class="detail-row"><span>Nome de preferência</span><strong>${esc(patient.preferred_name || 'Não informado')}</strong></div><div class="detail-row"><span>Sexo registrado</span><strong>${esc(({female:'Feminino',male:'Masculino',intersex:'Intersexo',not_informed:'Prefere não informar'})[patient.sex_at_birth] || 'Não informado')}</strong></div><div class="detail-row"><span>Código interno</span><strong>${esc(patient.record_code || 'Não informado')}</strong></div><div class="detail-row"><span>Data de nascimento</span><strong>${dateLabel(patient.birth_date)}</strong></div><div class="detail-row"><span>Telefone</span><strong>${esc(phoneLabel(patient.phone))}</strong></div><div class="detail-row"><span>E-mail</span><strong>${esc(patient.email || 'Não informado')}</strong></div><div class="detail-row"><span>Contato de emergência</span><strong>${esc([patient.emergency_contact_name, patient.emergency_contact_phone].filter(Boolean).join(' · ') || 'Não informado')}</strong></div><div class="detail-row"><span>Cadastrado em</span><strong>${dateLabel(patient.created_at)}</strong></div></div></section></div>`;
}

function clinicProfilePage() {
  const clinic = state.clinic || {};
  const field = (id, label, name, value, options = {}) => `<div class="field ${options.span ? 'span-2' : ''}"><label for="${id}">${label}</label><input id="${id}" name="${name}" type="${options.type || 'text'}" maxlength="${options.max || 160}" value="${esc(value || '')}" ${options.autocomplete ? `autocomplete="${options.autocomplete}"` : ''} ${options.required ? 'required' : ''} ${options.placeholder ? `placeholder="${options.placeholder}"` : ''}></div>`;
  const logoPreview = clinic.logoSignedUrl ? '<img src="' + esc(clinic.logoSignedUrl) + '" alt="Logo atual da clínica">' : '<span aria-hidden="true">' + esc(initials(clinic.name || 'EX')) + '</span>';
  const logoControl = '<div class="clinic-logo-setting"><div class="clinic-logo-preview">' + logoPreview + '</div><div class="clinic-logo-copy"><label for="clinicLogo">Logo da clínica</label><input id="clinicLogo" name="clinicLogo" type="file" accept="image/png,image/jpeg,image/webp"><span class="form-help">PNG, JPG ou WebP · até 2 MB. Salve o perfil para aplicar a logo.</span></div></div>';
  return `<div class="page-heading"><div><h1>Perfil da clínica</h1><p>Dados profissionais usados na identificação e no contato com a clínica.</p></div></div>${state.notice ? `<div class="notice ${esc(state.noticeKind || 'info')}" role="status"><span>i</span><span>${esc(state.notice)}</span></div>` : ''}${state.error ? `<div class="notice error" role="alert"><span>!</span><span>${esc(state.error)}</span></div>` : ''}<section class="surface-card detail-panel profile-card"><form data-form="clinic-profile" novalidate>${logoControl}<div class="profile-form-section"><div class="surface-heading"><div><h2>Identificação</h2><p>Informações da unidade e do responsável técnico.</p></div></div><div class="form-grid">${field('clinicName','Nome da clínica *','clinicName',clinic.name,{required:true,autocomplete:'organization'})}${field('clinicCnpj','CNPJ','cnpj',clinic.cnpj,{max:24,placeholder:'00.000.000/0000-00'})}${field('clinicPhone','Telefone da clínica','phone',clinic.phone,{type:'tel',max:40,autocomplete:'tel'})}${field('clinicContactEmail','E-mail de contato','contactEmail',clinic.contact_email,{type:'email',max:254,autocomplete:'email'})}${field('clinicProfessional','Profissional responsável *','fullName',state.profile?.full_name,{required:true,autocomplete:'name'})}${field('clinicCro','Registro profissional (CRO/UF)','croRegistration',clinic.cro_registration,{max:48,placeholder:'CRO-SP 00000'})}</div></div><div class="profile-form-section"><div class="surface-heading"><div><h2>Endereço</h2><p>Localização da clínica para consulta rápida.</p></div></div><div class="form-grid">${field('clinicPostalCode','CEP','postalCode',clinic.postal_code,{max:16,autocomplete:'postal-code'})}${field('clinicAddressLine','Logradouro','addressLine',clinic.address_line,{max:180,autocomplete:'address-line1',span:true})}${field('clinicAddressNumber','Número','addressNumber',clinic.address_number,{max:24})}${field('clinicAddressComplement','Complemento','addressComplement',clinic.address_complement,{max:120})}${field('clinicNeighborhood','Bairro','neighborhood',clinic.neighborhood,{max:120})}${field('clinicCity','Cidade','city',clinic.city,{max:120,autocomplete:'address-level2'})}${field('clinicState','UF','state',clinic.state,{max:2,autocomplete:'address-level1'})}</div></div><div class="profile-form-section account-summary"><div><h2>Acesso da conta</h2><p>O e-mail de acesso é gerenciado pela autenticação da conta.</p></div><strong>${esc(state.user?.email || '')}</strong></div><div class="form-footer"><p class="form-message" data-form-message role="status"></p><button class="button-primary" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Salvando…' : 'Salvar perfil'}</button></div></form></section>`;
}

function settingsPage() {
  const clinic = state.clinic || {};
  const profile = state.profile || {};
  const theme = document.documentElement.dataset.theme || 'light';
  const tab = ['system', 'agenda', 'appearance'].includes(state.settingsTab) ? state.settingsTab : 'system';
  const tabs = [['system', 'Sistema'], ['agenda', 'Agenda'], ['appearance', 'Aparência']];
  const buttons = tabs.map(([id, label]) => '<button class="settings-tab" id="settings-tab-' + id + '" type="button" role="tab" aria-selected="' + (tab === id) + '" aria-controls="settings-panel" tabindex="' + (tab === id ? '0' : '-1') + '" data-action="settings-tab" data-tab="' + id + '">' + label + '</button>').join('');
  const row = (label, value) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>';
  const card = (title, description, rows) => '<section class="surface-card settings-card settings-system-card"><div class="surface-heading"><div><h2>' + title + '</h2><p>' + description + '</p></div></div><dl class="settings-detail-list">' + rows + '</dl></section>';
  const system = '<div class="settings-system-grid">' +
    card('Identificação', 'Conta e unidade em uso nesta sessão.', row('Clínica', esc(clinic.name || 'Não informada')) + row('Responsável', esc(profile.full_name || 'Não informado')) + row('Conta de acesso', esc(state.user?.email || 'Não informado'))) +
    card('Preferências regionais', 'Parâmetros aplicados pela central neste dispositivo.', row('Idioma', 'Português (Brasil)') + row('Fuso horário', esc(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Do dispositivo')) + row('Unidade do ExoArc', 'Milímetros (mm)')) +
    card('Segurança', 'Controles ativos para os dados clínicos.', row('Verificação em duas etapas', '<span class="settings-status">Obrigatória</span>') + row('Isolamento dos dados', 'Por clínica') + row('Exclusão de arquivos', 'Bloqueada por padrão')) +
    card('Arquivos clínicos', 'Modelos e anexos permanecem vinculados ao caso.', row('Armazenamento', EXO_R2_API_URL ? '<span class="settings-status">Cloudflare R2 configurado</span>' : '<span class="settings-status settings-status-muted">Não configurado</span>') + row('Acesso', 'Privado e validado por sessão') + row('Retenção', '90 dias no On Demand (sem extensão); permanente nos planos')) +
    card('Documentos e privacidade', 'Leia os limites de uso e como os dados são tratados.', row('Termos', '<a class="settings-document-link" href="./termos-de-uso.html" target="_blank" rel="noopener">Abrir termos de uso</a>') + row('Privacidade', '<a class="settings-document-link" href="./politica-de-privacidade.html" target="_blank" rel="noopener">Abrir política de privacidade</a>') + row('Uso clínico', 'Exige validação profissional e regulatória')) +
    '</div>';
  const weekStart = '<select id="weekStartsOn" name="weekStartsOn"><option value="1"' + (Number(clinic.week_starts_on ?? 1) === 1 ? ' selected' : '') + '>Segunda-feira</option><option value="0"' + (Number(clinic.week_starts_on ?? 1) === 0 ? ' selected' : '') + '>Domingo</option></select>';
  const durations = [15, 30, 45, 60, 90, 120].map((minutes) => '<option value="' + minutes + '"' + (Number(clinic.default_appointment_minutes || 45) === minutes ? ' selected' : '') + '>' + (minutes < 60 ? minutes + ' min' : (minutes / 60) + ' h') + '</option>').join('');
  const appointmentTypeOptions = Object.entries(appointmentTypes).map(([value, label]) => '<option value="' + esc(value) + '"' + ((clinic.default_appointment_type || 'consultation') === value ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  const agenda = '<form data-form="settings" class="settings-panel-form" novalidate><section class="surface-card settings-card settings-agenda-card"><div class="surface-heading"><div><h2>Padrões da agenda</h2><p>Esses valores preenchem novos horários e podem ser alterados em cada agendamento.</p></div></div><div class="settings-fields"><div class="field"><label for="weekStartsOn">Primeiro dia da semana</label>' + weekStart + '</div><div class="field"><label for="defaultAppointmentMinutes">Duração inicial</label><select id="defaultAppointmentMinutes" name="defaultAppointmentMinutes">' + durations + '</select></div><div class="field"><label for="defaultAppointmentType">Tipo de agendamento inicial</label><select id="defaultAppointmentType" name="defaultAppointmentType">' + appointmentTypeOptions + '</select></div></div></section><div class="settings-save"><p class="form-message" data-form-message role="status"></p><button class="button-primary" type="submit" ' + (state.busy ? 'disabled' : '') + '>' + (state.busy ? 'Salvando…' : 'Salvar agenda') + '</button></div></form>';
  const appearance = '<section class="surface-card settings-card settings-appearance-card"><div class="surface-heading"><div><h2>Tema da central</h2><p>A preferência é salva neste navegador e também pode ser alterada pelo atalho no topo.</p></div></div><div class="settings-fields"><div class="field"><label for="interfaceTheme">Aparência</label><select id="interfaceTheme" name="interfaceTheme"><option value="light"' + (theme === 'light' ? ' selected' : '') + '>Claro</option><option value="dark"' + (theme === 'dark' ? ' selected' : '') + '>Escuro</option></select></div></div></section>';
  const panel = tab === 'system' ? system : tab === 'agenda' ? agenda : appearance;
  return '<div class="page-heading"><div><h1>Configurações</h1><p>Preferências da clínica e do ExoArc.</p></div></div>' +
    (state.notice ? '<div class="notice ' + esc(state.noticeKind || 'info') + '" role="status"><span>i</span><span>' + esc(state.notice) + '</span></div>' : '') +
    (state.error ? '<div class="notice error" role="alert"><span>!</span><span>' + esc(state.error) + '</span></div>' : '') +
    '<div class="settings-tabs" role="tablist" aria-label="Seções de configurações">' + buttons + '</div>' +
    '<div id="settings-panel" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-' + tab + '">' + panel + '</div>';
}
function modalView() {
  if (!state.modal) return '';
  const patient = state.modal.patient || state.selectedPatient;
  if (state.modal.type === 'patient') {
    const editing = Boolean(state.modal.patient);
    const value = (key) => esc(patient?.[key] || '');
    return `<div class="modal-backdrop" data-action="close-modal"><section class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="modalTitle" data-modal-content><header class="modal-head"><div><h2 id="modalTitle">${editing ? 'Editar paciente' : 'Adicionar paciente'}</h2><p>Identificação, contato e informações úteis para o atendimento.</p></div><button class="modal-close" type="button" aria-label="Fechar" data-action="close-modal">×</button></header><form data-form="patient" novalidate><div class="form-grid"><div class="field span-2"><label for="patientFullName">Nome completo *</label><input id="patientFullName" name="fullName" maxlength="200" autocomplete="name" value="${value('full_name')}" required></div><div class="field"><label for="patientPreferredName">Nome de preferência</label><input id="patientPreferredName" name="preferredName" maxlength="160" value="${value('preferred_name')}"></div><div class="field"><label for="patientCode">Código interno</label><input id="patientCode" name="recordCode" maxlength="80" value="${value('record_code')}" placeholder="Opcional"></div><div class="field"><label for="patientBirth">Data de nascimento</label><input id="patientBirth" name="birthDate" type="date" max="${new Date().toISOString().slice(0, 10)}" value="${value('birth_date')}"></div><div class="field"><label for="patientSex">Sexo registrado</label><select id="patientSex" name="sexAtBirth"><option value="">Não informado</option><option value="female" ${patient?.sex_at_birth === 'female' ? 'selected' : ''}>Feminino</option><option value="male" ${patient?.sex_at_birth === 'male' ? 'selected' : ''}>Masculino</option><option value="intersex" ${patient?.sex_at_birth === 'intersex' ? 'selected' : ''}>Intersexo</option><option value="not_informed" ${patient?.sex_at_birth === 'not_informed' ? 'selected' : ''}>Prefere não informar</option></select></div><div class="field"><label for="patientPhone">Telefone</label><input id="patientPhone" name="phone" type="tel" autocomplete="tel" maxlength="40" value="${value('phone')}"></div><div class="field"><label for="patientEmail">E-mail</label><input id="patientEmail" name="email" type="email" autocomplete="email" maxlength="254" value="${value('email')}"></div><div class="field"><label for="patientEmergencyName">Contato de emergência</label><input id="patientEmergencyName" name="emergencyContactName" maxlength="160" value="${value('emergency_contact_name')}"></div><div class="field"><label for="patientEmergencyPhone">Telefone de emergência</label><input id="patientEmergencyPhone" name="emergencyContactPhone" type="tel" maxlength="40" value="${value('emergency_contact_phone')}"></div></div><p class="form-help">Histórico de saúde, alergias e medicamentos ficam no prontuário clínico do paciente.</p><p class="form-message" data-form-message role="status"></p><div class="modal-actions"><button class="button-quiet" type="button" data-action="close-modal">Cancelar</button><button class="button-primary" type="submit" ${state.busy ? 'disabled' : ''}>${editing ? 'Salvar paciente' : 'Cadastrar paciente'}</button></div></form></section></div>`;
  }
  if (state.modal.type === 'case') {
    const item = state.modal.case || {};
    const editing = Boolean(item.id);
    const selected = (key, value) => item[key] === value ? 'selected' : '';
    const dueLocal = item.due_at ? localDateTimeValue(new Date(item.due_at)) : '';
    return `<div class="modal-backdrop" data-action="close-modal"><section class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="modalTitle" data-modal-content><header class="modal-head"><div><h2 id="modalTitle">${editing ? 'Ficha protética' : 'Novo caso protético'}</h2><p>Paciente: ${esc(patientDisplayName(patient))}. Esses dados acompanham o caso na produção.</p></div><button class="modal-close" type="button" aria-label="Fechar" data-action="close-modal">×</button></header><form data-form="case" data-id="${esc(item.id || '')}" novalidate><div class="form-grid"><div class="field span-2"><label for="caseTitle">Identificação do caso *</label><input id="caseTitle" name="title" maxlength="160" value="${esc(item.title || `Planejamento ${new Date().getFullYear()}`)}" required></div><div class="field"><label for="caseArch">Arcada</label><select id="caseArch" name="arch"><option value="lower" ${selected('arch','lower')}>Inferior</option><option value="upper" ${selected('arch','upper')}>Superior</option><option value="both" ${selected('arch','both')}>Ambas</option></select></div><div class="field"><label for="prosthesisType">Tipo de trabalho</label><select id="prosthesisType" name="prosthesisType"><option value="">Selecionar</option>${['Prótese protocolo','Prótese fixa unitária','Prótese parcial','Barra protética','Guia cirúrgico','Fixador de mini pilar','Outro'].map((v) => `<option ${item.prosthesis_type === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div><div class="field"><label for="caseTeeth">Elementos dentários</label><input id="caseTeeth" name="toothPositions" maxlength="160" value="${esc((item.tooth_positions || []).join(', '))}" placeholder="Ex.: 11, 12, 21"></div><div class="field"><label for="caseMaterial">Material</label><input id="caseMaterial" name="material" maxlength="120" value="${esc(item.material || '')}" placeholder="Ex.: titânio, zircônia"></div><div class="field"><label for="caseShade">Cor / escala</label><input id="caseShade" name="shade" maxlength="40" value="${esc(item.shade || '')}" placeholder="Ex.: A2"></div><div class="field"><label for="caseImplantSystem">Sistema de implante</label><input id="caseImplantSystem" name="implantSystem" maxlength="120" value="${esc(item.implant_system || '')}"></div><div class="field"><label for="caseConnection">Conexão / plataforma</label><input id="caseConnection" name="implantConnection" maxlength="120" value="${esc(item.implant_connection || '')}"></div><div class="field"><label for="caseDue">Prazo de entrega</label><input id="caseDue" name="dueAt" type="datetime-local" value="${esc(dueLocal)}"></div><div class="field"><label for="caseStage">Etapa de produção</label><select id="caseStage" name="productionStage">${Object.entries(productionStages).map(([key, label]) => `<option value="${key}" ${selected('production_stage', key) || (!item.production_stage && key === 'intake') ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></div><div class="field"><label for="caseApproval">Aprovação do planejamento</label><select id="caseApproval" name="approvalStatus"><option value="pending" ${selected('approval_status','pending') || (!item.approval_status ? 'selected' : '')}>Aguardando aprovação</option><option value="approved" ${selected('approval_status','approved')}>Aprovado</option><option value="changes_requested" ${selected('approval_status','changes_requested')}>Ajustes solicitados</option></select></div><div class="field span-2"><label for="caseComponents">Componentes e observações técnicas</label><textarea id="caseComponents" name="componentNotes" maxlength="4000">${esc(item.component_specifications?.notes || '')}</textarea></div></div><p class="form-help">Anexe ao caso apenas STL, DICOM, PDF ou imagens clínicas. O planejamento do ExoArc é salvo diretamente no caso.</p><p class="form-message" data-form-message role="status"></p><div class="modal-actions"><button class="button-quiet" type="button" data-action="close-modal">Cancelar</button><button class="button-primary" type="submit" ${state.busy ? 'disabled' : ''}>${editing ? 'Salvar ficha' : 'Criar caso'}</button></div></form></section></div>`;
  }
  if (state.modal.type === 'appointment') {
    const appointment = state.modal.appointment || null;
    const starts = appointment ? new Date(appointment.starts_at) : new Date();
    if (!appointment) starts.setMinutes(Math.ceil(starts.getMinutes() / 15) * 15, 0, 0);
    const ends = appointment ? new Date(appointment.ends_at) : new Date(starts.getTime() + Number(state.clinic?.default_appointment_minutes || 45) * 60000);
    const patientCases = state.cases.filter((item) => !['completed', 'archived'].includes(item.status));
    return `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle" data-modal-content><header class="modal-head"><div><h2 id="modalTitle">${appointment ? 'Editar agendamento' : 'Novo agendamento'}</h2><p>Consultas e procedimentos da clínica.</p></div><button class="modal-close" type="button" aria-label="Fechar" data-action="close-modal">×</button></header><form data-form="appointment" data-id="${esc(appointment?.id || '')}" novalidate><div class="field"><label for="appointmentTitle">Motivo / procedimento *</label><input id="appointmentTitle" name="title" maxlength="160" value="${esc(appointment?.title || '')}" required placeholder="Ex.: prova da prótese"></div><div class="field"><label for="appointmentPatient">Paciente</label><select id="appointmentPatient" name="patientId" data-filter-cases><option value="">Sem paciente vinculado</option>${state.patients.filter((entry) => entry.status === 'active').map((entry) => `<option value="${esc(entry.id)}" ${patient?.id === entry.id ? 'selected' : ''}>${esc(patientDisplayName(entry))}</option>`).join('')}</select></div><div class="field"><label for="appointmentCase">Caso protético relacionado</label><select id="appointmentCase" name="caseId" ${patient ? '' : 'disabled'}><option value="">Sem caso vinculado</option>${patientCases.map((item) => `<option value="${esc(item.id)}" data-patient="${esc(item.patient_id)}" ${item.id === appointment?.case_id ? 'selected' : ''} ${patient?.id && item.patient_id !== patient.id ? 'hidden' : ''}>${esc(item.title)} · ${esc(productionStages[item.production_stage] || productionStages.intake)}</option>`).join('')}</select></div><div class="field"><label for="appointmentType">Tipo</label><select id="appointmentType" name="appointmentType">${Object.entries(appointmentTypes).map(([key, label]) => `<option value="${key}" ${(appointment?.appointment_type || state.clinic?.default_appointment_type || 'consultation') === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></div><div class="form-grid"><div class="field"><label for="appointmentStart">Início</label><input id="appointmentStart" name="startsAt" type="datetime-local" value="${localDateTimeValue(starts)}" required></div><div class="field"><label for="appointmentEnd">Término</label><input id="appointmentEnd" name="endsAt" type="datetime-local" value="${localDateTimeValue(ends)}" required></div></div><div class="field"><label for="appointmentNotes">Observações</label><textarea id="appointmentNotes" name="notes" maxlength="2000">${esc(appointment?.notes || '')}</textarea></div><p class="form-message" data-form-message role="status"></p><div class="modal-actions"><button class="button-quiet" type="button" data-action="close-modal">Cancelar</button><button class="button-primary" type="submit">${appointment ? 'Salvar agendamento' : 'Agendar'}</button></div></form></section></div>`;
  }
  return '';
}

function shellView() {
  const titles = { overview: 'Visão geral', patients: 'Pacientes', profile: 'Perfil da clínica', settings: 'Configurações', agenda: 'Agenda', production: 'Produção protética', billing: 'Cobrança', 'patient-detail': patientDisplayName(state.selectedPatient) };
  const pageTitle = titles[state.page] || 'Central da clínica';
  const pageBody = state.page === 'billing' ? billingPage() : state.page === 'profile' ? clinicProfilePage() : state.page === 'settings' ? settingsPage() : state.page === 'patient-detail' ? patientDetailPage() : state.page === 'patients' ? patientsPage() : state.page === 'agenda' ? agendaPage() : state.page === 'production' ? productionPage() : overviewPage();
  const navItem = (page, label, icon, active) => `<button class="nav-item" type="button" aria-current="${active ? 'page' : 'false'}" data-action="navigate" data-page="${page}"><span class="nav-icon">${uiIcon(icon)}</span><span class="nav-text">${label}</span></button>`;
  return `<div class="portal-shell"><aside class="portal-sidebar"><div class="sidebar-brand">${brand()}</div><p class="nav-label">GESTÃO</p><nav class="portal-nav" aria-label="Navegação principal">${navItem('overview','Visão geral','home',state.page === 'overview')}${navItem('patients','Pacientes','patients',['patients','patient-detail'].includes(state.page))}${navItem('agenda','Agenda','calendar',state.page === 'agenda')}${navItem('production','Produção protética','cases',state.page === 'production')}${navItem('billing','Cobrança','billing',state.page === 'billing')}${navItem('profile','Perfil da clínica','clinic',state.page === 'profile')}${navItem('settings','Configurações','settings',state.page === 'settings')}</nav><div class="sidebar-bottom"><div class="user-card"><button class="clinic-logo-link" type="button" data-action="navigate" data-page="profile" aria-label="Abrir perfil da clínica" title="Abrir perfil da clínica">${state.clinic?.logoSignedUrl ? '<img src="' + esc(state.clinic.logoSignedUrl) + '" alt="">' : '<span class="avatar">' + esc(initials(state.clinic?.name || '')) + '</span>'}</button><div class="user-card-text"><strong>${esc(state.profile?.full_name || '')}</strong><span>${esc(state.user?.email || '')}</span></div></div><button class="button-quiet signout-button" type="button" data-action="signout"><span aria-hidden="true">↪</span><span class="nav-text">Sair da conta</span></button></div></aside><main class="portal-main"><header class="portal-topbar"><div class="breadcrumb">Exo Implant CAD <span aria-hidden="true">/</span> ${esc(pageTitle)}</div><div class="topbar-actions">${themeToggle()}<span class="user-inline" style="color:var(--muted);font-size:11px">${esc(state.clinic?.name || '')}</span><button class="button-quiet topbar-signout" type="button" data-action="signout">Sair</button></div></header><div class="main-content">${pageBody}</div></main></div>${modalView()}`;
}

function render() {
  if (state.busy && !state.user) {
    root.innerHTML = '<div class="loading"><span class="spinner" aria-label="Carregando"></span></div>';
    return;
  }
  if (state.authMode === 'reset') root.innerHTML = authView();
  else if (!state.user) root.innerHTML = authView();
  else if (state.authMode === 'mfa-setup' || state.authMode === 'mfa-challenge') root.innerHTML = mfaView();
  else if (!state.profile || !state.clinic) root.innerHTML = onboardingView();
  else root.innerHTML = shellView();
}

async function continueSecureSession(user) {
  if (!user) return;
  state.user = user;
  if (securityCheckPromise) return securityCheckPromise;
  securityCheckPromise = (async () => {
    const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalError) throw aalError;
    if (aalData.currentLevel === 'aal2') {
      state.authMode = 'login';
      const returnTo = new URLSearchParams(location.search).get('return');
      if (returnTo) {
        const target = new URL(returnTo, location.href);
        if (target.origin === location.origin && target.pathname.endsWith('/index.html')) {
          location.replace(target.href);
          return;
        }
      }
      await loadWorkspace(user);
      return;
    }
    const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
    if (factorsError) throw factorsError;
    const verified = (factors.totp || []).find((factor) => factor.status === 'verified');
    if (verified) {
      state.mfaFactorId = verified.id;
      state.authMode = 'mfa-challenge';
      state.notice = '';
      render();
      return;
    }
    for (const pending of (factors.totp || []).filter((factor) => factor.status !== 'verified')) {
      await supabase.auth.mfa.unenroll({ factorId: pending.id });
    }
    const { data: enrolled, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Exo Implant CAD' });
    if (enrollError) throw enrollError;
    state.mfaFactorId = enrolled.id;
    state.mfaQrCode = enrolled.totp?.qr_code || '';
    state.mfaSecret = enrolled.totp?.secret || '';
    state.authMode = 'mfa-setup';
    state.notice = '';
    render();
  })();
  try { await securityCheckPromise; }
  catch (error) {
    console.error('Falha ao validar a segurança da conta.', error);
    state.authMode = 'mfa-error';
    render();
  } finally { securityCheckPromise = null; }
}

async function submitMfa(form) {
  const code = String(new FormData(form).get('code') || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(code) || !state.mfaFactorId) return formMessage(form, 'Informe o código de seis dígitos do aplicativo.', 'error');
  state.busy = true;
  render();
  try {
    const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId: state.mfaFactorId });
    if (challengeError) throw challengeError;
    const { error: verifyError } = await supabase.auth.mfa.verify({ factorId: state.mfaFactorId, challengeId: challenge.id, code });
    if (verifyError) throw verifyError;
    state.busy = false;
    state.mfaQrCode = '';
    state.mfaSecret = '';
    state.authMode = 'login';
    const { data: sessionData } = await supabase.auth.getSession();
    await continueSecureSession(sessionData.session?.user || state.user);
  } catch (error) {
    console.error('Falha ao verificar o código MFA.', error);
    state.busy = false;
    render();
    const activeForm = root.querySelector('[data-form="mfa"]');
    if (activeForm) formMessage(activeForm, 'Código inválido ou expirado. Confira o aplicativo e tente novamente.', 'error');
  }
}

async function loadWorkspace(user) {
  if (!user) return;
  if (activeWorkspaceId === user.id && workspacePromise) return workspacePromise;
  activeWorkspaceId = user.id;
  state.user = user;
  state.error = '';
  workspacePromise = (async () => {
    const [profileResult, clinicsResult] = await Promise.all([
      supabase.from('exo_profiles').select('user_id,full_name,created_at,updated_at').eq('user_id', user.id).maybeSingle(),
      supabase.from('exo_clinics').select('*').eq('owner_id', user.id).order('created_at', { ascending: true }).limit(1),
    ]);
    if (profileResult.error || clinicsResult.error) {
      state.error = 'Não foi possível carregar seu espaço de trabalho. Atualize a página ou entre novamente.';
      state.profile = null;
      state.clinic = null;
      render();
      return;
    }
    state.profile = profileResult.data;
    state.clinic = clinicsResult.data?.[0] || null;
    if (!state.profile || !state.clinic) {
      state.page = 'onboarding';
      render();
      return;
    }
    await refreshClinicLogo();
    await loadRecords();
    await loadBilling();
    render();
  })();
  return workspacePromise;
}

async function loadBilling() {
  if (!state.clinic) return;
  const [billingResult, purchasesResult, accessResult, catalogResult] = await Promise.all([
    supabase.from('exo_clinic_billing').select('clinic_id,stripe_customer_id,stripe_subscription_id,plan_key,billing_mode,status,included_active_patients,extra_active_patient_quantity,current_period_end,cancel_at_period_end,last_invoice_status').eq('clinic_id', state.clinic.id).maybeSingle(),
    supabase.from('exo_on_demand_purchases').select('id,clinic_id,patient_id,status,retention_status,stripe_retention_subscription_id,paid_at,expires_at,extended_until,created_at').eq('clinic_id', state.clinic.id).order('created_at', { ascending: false }).limit(100),
    supabase.rpc('exo_clinic_access_summary', { p_clinic: state.clinic.id }),
    supabase.rpc('exo_billing_catalog'),
  ]);
  state.clinicAccess = accessResult.error ? null : accessResult.data;
  state.billingCatalog = Array.isArray(catalogResult.data) ? catalogResult.data : [];
  if (billingResult.error || purchasesResult.error) {
    console.warn('Não foi possível carregar o resumo de cobrança da clínica.');
    return;
  }
  state.billing = billingResult.data;
  state.onDemandPurchases = purchasesResult.data || [];
}

async function hasPatientBillingAccess(patientId) {
  if (!patientId || !state.clinic) return false;
  const { data, error } = await supabase.rpc('exo_has_patient_billing_access', {
    p_clinic_id: state.clinic.id, p_patient_id: patientId,
  });
  return !error && data === true;
}

function patientLimitMessage(error) {
  if (error?.message === 'exo_patient_limit') return 'A clínica atingiu o limite de pacientes ativos. Arquive um paciente ou solicite a revisão do limite.';
  if (error?.message === 'exo_unique_patient_limit') return 'O teste atingiu a quantidade total de pacientes permitida. Fale com o suporte para ampliar o acesso.';
  if (error?.message === 'exo_clinic_suspended') return 'O acesso operacional da clínica está suspenso. Fale com o suporte.';
  return '';
}

async function syncPatientAddonQuantity() {
  if (!state.billing?.stripe_subscription_id || !['active', 'trialing'].includes(state.billing.status)) return;
  const { error } = await supabase.functions.invoke('sync-patient-addon-quantity', {
    body: {},
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  });
  if (error) {
    console.warn('A sincronização de pacientes adicionais ficará pendente até reconectar a cobrança.');
    showToast('Paciente salvo. A cobrança de pacientes adicionais precisa ser sincronizada.');
  }
}

async function launchBillingCheckout(kind, payload = {}) {
  if (state.busy) return;
  state.busy = true;
  state.error = '';
  render();
  try {
    const { data, error } = await supabase.functions.invoke('create-billing-checkout', {
      body: { kind, ...payload },
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    if (error || !data?.url) throw error || new Error('checkout_unavailable');
    location.assign(data.url);
  } catch (error) {
    console.error('Não foi possível iniciar o checkout da clínica.', error);
    state.busy = false;
    state.error = error?.context?.body?.error || 'Não foi possível abrir o pagamento. Confira a configuração de cobrança e tente novamente.';
    render();
  }
}

async function openBillingPortal(purchaseId = '') {
  if (state.busy) return;
  state.busy = true;
  render();
  try {
    const { data, error } = await supabase.functions.invoke('create-billing-portal', { body: purchaseId ? { purchase_id: purchaseId } : {} });
    if (error || !data?.url) throw error || new Error('portal_unavailable');
    location.assign(data.url);
  } catch (error) {
    console.error('Não foi possível abrir o portal de cobrança.', error);
    state.busy = false;
    state.error = error?.context?.body?.error || 'Não foi possível abrir o portal da Stripe. Tente novamente.';
    render();
  }
}

async function refreshClinicLogo() {
  const clinic = state.clinic;
  if (!clinic) return;
  clinic.logoSignedUrl = '';
  if (!clinic.logo_path) return;
  try {
    const { data, error } = await supabase.storage.from('exo-clinic-logos').createSignedUrl(clinic.logo_path, 86400);
    if (!error && data?.signedUrl) clinic.logoSignedUrl = data.signedUrl;
  } catch (error) {
    console.warn('Não foi possível carregar a logo da clínica.', error);
  }
}

async function loadRecords({ append = false } = {}) {
  if (!state.clinic) return;
  const start = append ? state.patients.length : 0;
  const end = start + 99;
  const appointmentFloor = new Date(Date.now() - 60 * 86400000).toISOString();
  const appointmentCeiling = new Date(Date.now() + 180 * 86400000).toISOString();
  const [patientsResult, casesResult, activePatientsResult, activeCasesResult, completedCasesResult, followUpsResult, appointmentsResult] = await Promise.all([
    supabase.from('exo_patients').select('id,clinic_id,record_code,full_name,preferred_name,sex_at_birth,email,emergency_contact_name,emergency_contact_phone,birth_date,phone,status,created_at,updated_at', { count: 'exact' }).eq('clinic_id', state.clinic.id).order('updated_at', { ascending: false }).range(start, end),
    supabase.from('exo_cases').select('id,clinic_id,patient_id,title,arch,status,prosthesis_type,tooth_positions,implant_system,implant_connection,material,shade,component_specifications,due_at,production_stage,approval_status,approved_at,revision,created_at,updated_at').eq('clinic_id', state.clinic.id).order('updated_at', { ascending: false }).limit(500),
    supabase.from('exo_patients').select('id', { count: 'exact', head: true }).eq('clinic_id', state.clinic.id).eq('status', 'active'),
    supabase.from('exo_cases').select('id', { count: 'exact', head: true }).eq('clinic_id', state.clinic.id).in('status', ['draft', 'planning', 'review']),
    supabase.from('exo_cases').select('id', { count: 'exact', head: true }).eq('clinic_id', state.clinic.id).eq('status', 'completed'),
    supabase.from('exo_follow_ups').select('id,clinic_id,patient_id,title,due_at,note,status,created_at').eq('clinic_id', state.clinic.id).eq('status', 'planned').order('due_at').limit(100),
    supabase.from('exo_appointments').select('id,clinic_id,patient_id,case_id,title,appointment_type,starts_at,ends_at,status,notes,created_at,updated_at').eq('clinic_id', state.clinic.id).gte('starts_at', appointmentFloor).lte('starts_at', appointmentCeiling).order('starts_at').limit(1000),
  ]);
  if (patientsResult.error || casesResult.error || activePatientsResult.error || activeCasesResult.error || completedCasesResult.error || followUpsResult.error || appointmentsResult.error) {
    state.error = 'Não foi possível carregar pacientes e casos. Confira sua conexão e tente novamente.';
    return;
  }
  state.patientCount = patientsResult.count || 0;
  state.patients = append ? [...state.patients, ...(patientsResult.data || [])] : (patientsResult.data || []);
  state.cases = casesResult.data || [];
  state.followUps = followUpsResult.data || [];
  state.appointments = appointmentsResult.data || [];
  state.stats = { activePatients: activePatientsResult.count || 0, activeCases: activeCasesResult.count || 0, completedCases: completedCasesResult.count || 0 };
  state.error = '';
}

async function loadPatientContext(patient) {
  if (!patient || !state.clinic) return;
  state.clinicalRecord = null;
  state.caseEvents = [];
  state.caseFiles = {};
  const patientCases = state.cases.filter((item) => item.patient_id === patient.id);
  const caseIds = patientCases.map((item) => item.id);
  const [recordResult, followupResult, eventsResult] = await Promise.all([
    supabase.from('exo_patient_clinical_records').select('*').eq('clinic_id', state.clinic.id).eq('patient_id', patient.id).maybeSingle(),
    supabase.from('exo_follow_ups').select('*').eq('clinic_id', state.clinic.id).eq('patient_id', patient.id).order('due_at', { ascending: false }).limit(100),
    caseIds.length ? supabase.from('exo_case_events').select('*').eq('clinic_id', state.clinic.id).in('case_id', caseIds).order('created_at', { ascending: false }).limit(200) : Promise.resolve({ data: [], error: null }),
  ]);
  if (recordResult.error || followupResult.error || eventsResult.error) {
    state.error = 'Não foi possível carregar o prontuário ou o histórico deste paciente.';
    return;
  }
  state.clinicalRecord = recordResult.data;
  state.followUps = [...state.followUps.filter((item) => item.patient_id !== patient.id), ...(followupResult.data || [])];
  state.caseEvents = eventsResult.data || [];
  const assetResult = caseIds.length
    ? await supabase.from('exo_case_assets').select('id,case_id,asset_type,object_path,storage_provider,file_name,byte_size,sha256,storage_status,created_at').eq('clinic_id', state.clinic.id).in('case_id', caseIds).order('created_at')
    : { data: [], error: null };
  if (assetResult.error) { state.error = 'Não foi possível listar os arquivos clínicos deste paciente.'; return; }
  for (const item of patientCases) state.caseFiles[item.id] = [];
  await Promise.all((assetResult.data || []).map(async (asset) => {
    const pathName = asset.object_path.split('/').pop();
    const file = { ...asset, name: asset.file_name || pathName, url: '' };
    if (asset.storage_provider === 'supabase') {
      const { data, error } = await supabase.storage.from('exo-case-files').createSignedUrl(asset.object_path, 300);
      if (error) return;
      file.url = data.signedUrl;
    }
    state.caseFiles[asset.case_id]?.push(file);
  }));
}

async function saveOnboarding(form) {
  const data = new FormData(form);
  const fullName = String(data.get('fullName') || '').trim();
  const clinicName = String(data.get('clinicName') || '').trim();
  if (fullName.length < 2 || clinicName.length < 2) return formMessage(form, 'Informe seu nome e o nome da clínica.', 'error');
  state.busy = true; render();
  try {
    if (!state.profile) {
      const result = await supabase.from('exo_profiles').insert({ user_id: state.user.id, full_name: fullName }).select().single();
      if (result.error) throw result.error;
      state.profile = result.data;
    } else {
      const result = await supabase.from('exo_profiles').update({ full_name: fullName, updated_at: new Date().toISOString() }).eq('user_id', state.user.id).select().single();
      if (result.error) throw result.error;
      state.profile = result.data;
    }
    if (!state.clinic) {
      const result = await supabase.from('exo_clinics').insert({ owner_id: state.user.id, name: clinicName }).select().single();
      if (result.error) throw result.error;
      state.clinic = result.data;
    }
    state.page = 'overview';
    state.notice = 'Clínica configurada. Você já pode cadastrar o primeiro paciente.';
    await loadRecords();
  } catch (error) {
    console.error('Falha ao salvar a configuração inicial da clínica.', error);
    state.error = 'Não foi possível salvar. Confira sua conexão e tente novamente.';
  } finally {
    state.busy = false;
    render();
  }
}

function formMessage(form, message, kind = 'success') {
  const node = form.querySelector('[data-form-message]');
  if (node) { node.textContent = message; node.dataset.kind = kind; }
}

async function submitAuth(form) {
  const data = new FormData(form);
  const mode = form.dataset.mode;
  const email = String(data.get('email') || '').trim().toLowerCase();
  state.busy = true;
  render();
  try {
    if (mode === 'login') {
      const result = await supabase.auth.signInWithPassword({ email, password: String(data.get('password') || '') });
      if (result.error) throw result.error;
      state.user = result.data.user;
      state.notice = '';
      await continueSecureSession(result.data.user);
    } else if (mode === 'signup') {
      const password = String(data.get('password') || '');
      if (password !== String(data.get('passwordConfirm') || '')) throw new Error('As senhas informadas são diferentes.');
      if (password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      const redirectTo = new URL('./portal.html', window.location.href).toString();
      const result = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } });
      if (result.error) throw result.error;
      if (result.data.session && result.data.user) {
        state.user = result.data.user;
        await continueSecureSession(result.data.user);
      } else {
        state.busy = false;
        state.authMode = 'login';
        state.notice = 'Conta criada. Confira sua caixa de entrada para confirmar o e-mail e depois entre na central.';
      }
    } else if (mode === 'recover') {
      const redirectTo = new URL('./portal.html?flow=recovery', window.location.href).toString();
      const result = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
      if (result.error) throw result.error;
      state.busy = false;
      state.authMode = 'login';
      state.notice = 'Se houver uma conta com esse e-mail, você receberá as instruções para redefinir a senha.';
    } else if (mode === 'reset') {
      const password = String(data.get('password') || '');
      if (password !== String(data.get('passwordConfirm') || '')) throw new Error('As senhas informadas são diferentes.');
      if (password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      const result = await supabase.auth.updateUser({ password });
      if (result.error) throw result.error;
      state.authMode = 'login';
      state.notice = 'Senha atualizada. Entre usando sua nova senha.';
      await supabase.auth.signOut();
      state.user = null;
    }
  } catch (error) {
    console.error('Falha no fluxo de autenticação.', error);
    state.busy = false;
    state.notice = error.message === 'As senhas informadas são diferentes.' || error.message.startsWith('A senha precisa') ? error.message : mode === 'login' ? 'E-mail ou senha inválidos. Confira os dados e tente novamente.' : mode === 'signup' ? 'Não foi possível criar a conta. Confira o e-mail e tente novamente.' : 'Não foi possível concluir esta solicitação. Tente novamente.';
    state.noticeKind = 'error';
  }
  state.busy = false;
  render();
}

async function savePatient(form) {
  const data = new FormData(form);
  const fullName = String(data.get('fullName') || '').trim();
  const recordCode = String(data.get('recordCode') || '').trim() || null;
  const birthDate = String(data.get('birthDate') || '') || null;
  const phone = String(data.get('phone') || '').trim() || null;
  const email = String(data.get('email') || '').trim().toLowerCase() || null;
  const preferredName = String(data.get('preferredName') || '').trim() || null;
  const sexAtBirth = String(data.get('sexAtBirth') || '') || null;
  const emergencyContactName = String(data.get('emergencyContactName') || '').trim() || null;
  const emergencyContactPhone = String(data.get('emergencyContactPhone') || '').trim() || null;
  if (fullName.length < 2) return formMessage(form, 'Informe o nome completo do paciente.', 'error');
  if (birthDate && new Date(`${birthDate}T00:00:00`) > new Date()) return formMessage(form, 'A data de nascimento não pode estar no futuro.', 'error');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return formMessage(form, 'Confira o formato do e-mail.', 'error');
  state.busy = true; render();
  try {
    const existing = state.modal?.patient;
    const query = existing
      ? supabase.from('exo_patients').update({ full_name: fullName, preferred_name: preferredName, sex_at_birth: sexAtBirth, email, emergency_contact_name: emergencyContactName, emergency_contact_phone: emergencyContactPhone, record_code: recordCode, birth_date: birthDate, phone, updated_at: new Date().toISOString() }).eq('id', existing.id).eq('clinic_id', state.clinic.id)
      : supabase.from('exo_patients').insert({ clinic_id: state.clinic.id, full_name: fullName, preferred_name: preferredName, sex_at_birth: sexAtBirth, email, emergency_contact_name: emergencyContactName, emergency_contact_phone: emergencyContactPhone, record_code: recordCode, birth_date: birthDate, phone });
    const result = await query.select().single();
    if (result.error) throw result.error;
    if (state.selectedPatient?.id === result.data.id) state.selectedPatient = result.data;
    await loadRecords();
    if (!existing) {
      await syncPatientAddonQuantity();
      await loadBilling();
    }
    state.modal = null;
    state.notice = existing ? 'Dados do paciente atualizados.' : 'Paciente cadastrado na clínica.';
    state.noticeKind = 'success';
  } catch (error) {
    console.error('Falha ao salvar paciente.', error);
    state.busy = false;
    render();
    const activeForm = root.querySelector('[data-form="patient"]');
    if (activeForm) formMessage(activeForm, patientLimitMessage(error) || 'Não foi possível salvar. Confira os dados e tente novamente.', 'error');
    return;
  }
  state.busy = false; render();
}

async function saveCase(form) {
  const data = new FormData(form);
  const title = String(data.get('title') || '').trim();
  const arch = String(data.get('arch') || 'lower');
  const dueValue = String(data.get('dueAt') || '');
  const toothPositions = String(data.get('toothPositions') || '').split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean);
  if (!state.selectedPatient || title.length < 2) return formMessage(form, 'Informe um nome para o caso.', 'error');
  if (toothPositions.length > 32) return formMessage(form, 'Informe no máximo 32 elementos dentários.', 'error');
  if (toothPositions.some((item) => !/^[1-8][1-8]$/.test(item))) return formMessage(form, 'Use a numeração FDI de dois dígitos nos elementos (ex.: 11, 24, 36).', 'error');
  if (dueValue && Number.isNaN(new Date(dueValue).getTime())) return formMessage(form, 'Confira a data de entrega.', 'error');
  const existing = state.modal?.case;
  const approvalStatus = String(data.get('approvalStatus') || 'pending');
  const payload = {
    title, arch,
    prosthesis_type: String(data.get('prosthesisType') || '').trim() || null,
    tooth_positions: toothPositions,
    implant_system: String(data.get('implantSystem') || '').trim() || null,
    implant_connection: String(data.get('implantConnection') || '').trim() || null,
    material: String(data.get('material') || '').trim() || null,
    shade: String(data.get('shade') || '').trim() || null,
    component_specifications: { notes: String(data.get('componentNotes') || '').trim() },
    due_at: dueValue ? new Date(dueValue).toISOString() : null,
    production_stage: String(data.get('productionStage') || 'intake'),
    approval_status: approvalStatus,
    approved_at: approvalStatus === 'approved' ? (existing?.approved_at || new Date().toISOString()) : null,
    revision: existing && approvalStatus === 'changes_requested' ? Math.max(1, Number(existing.revision || 1) + 1) : Math.max(1, Number(existing?.revision || 1)),
    updated_at: new Date().toISOString(),
  };
  state.busy = true; render();
  const query = existing
    ? supabase.from('exo_cases').update(payload).eq('id', existing.id).eq('clinic_id', state.clinic.id)
    : supabase.from('exo_cases').insert({ ...payload, clinic_id: state.clinic.id, patient_id: state.selectedPatient.id, status: 'draft' });
  const result = await query.select().single();
  state.busy = false;
  if (result.error) {
    console.error('Falha ao criar caso.', result.error);
    render();
    const activeForm = root.querySelector('[data-form="case"]');
    if (activeForm) formMessage(activeForm, 'Não foi possível registrar o caso. Tente novamente.', 'error');
    return;
  }
  state.modal = null;
  await loadRecords();
  await loadPatientContext(state.selectedPatient);
  state.notice = existing ? 'Ficha protética atualizada.' : 'Caso criado. Anexe arquivos clínicos ou abra o ExoArc para iniciar o planejamento.';
  state.noticeKind = 'success';
  render();
}

async function saveClinicProfile(form) {
  const data = new FormData(form);
  const clinicName = String(data.get('clinicName') || '').trim();
  const fullName = String(data.get('fullName') || '').trim();
  const logoFile = data.get('clinicLogo');
  const hasLogo = Boolean(logoFile && typeof logoFile === 'object' && logoFile.size > 0);
  if (clinicName.length < 2 || fullName.length < 2) return formMessage(form, 'Preencha o nome da clínica e o seu nome.', 'error');
  if (hasLogo && (!['image/png', 'image/jpeg', 'image/webp'].includes(logoFile.type) || logoFile.size > 2 * 1024 * 1024)) {
    return formMessage(form, 'Escolha uma imagem PNG, JPG ou WebP de até 2 MB.', 'error');
  }

  state.busy = true;
  state.error = '';
  render();
  try {
    let logoPath = state.clinic.logo_path || null;
    if (hasLogo) {
      logoPath = state.clinic.id + '/logo';
      const { error: logoError } = await supabase.storage.from('exo-clinic-logos').upload(logoPath, logoFile, {
        cacheControl: '86400',
        contentType: logoFile.type,
        upsert: true,
      });
      if (logoError) throw new Error('Não foi possível enviar a logo. Confira o formato e tente novamente.');
    }

    const [clinicResult, profileResult] = await Promise.all([
      supabase.from('exo_clinics').update({
        name: clinicName,
        cnpj: String(data.get('cnpj') || '').trim() || null,
        phone: String(data.get('phone') || '').trim() || null,
        contact_email: String(data.get('contactEmail') || '').trim() || null,
        cro_registration: String(data.get('croRegistration') || '').trim() || null,
        postal_code: String(data.get('postalCode') || '').trim() || null,
        address_line: String(data.get('addressLine') || '').trim() || null,
        address_number: String(data.get('addressNumber') || '').trim() || null,
        address_complement: String(data.get('addressComplement') || '').trim() || null,
        neighborhood: String(data.get('neighborhood') || '').trim() || null,
        city: String(data.get('city') || '').trim() || null,
        state: String(data.get('state') || '').trim().toUpperCase().slice(0, 2) || null,
        logo_path: logoPath,
        updated_at: new Date().toISOString(),
      }).eq('id', state.clinic.id).select().single(),
      supabase.from('exo_profiles').update({ full_name: fullName, updated_at: new Date().toISOString() }).eq('user_id', state.user.id).select().single(),
    ]);

    if (clinicResult.error || profileResult.error) {
      if (!clinicResult.error) state.clinic = clinicResult.data;
      if (!profileResult.error) state.profile = profileResult.data;
      state.error = 'Não foi possível salvar todas as alterações. Revise os dados e tente novamente.';
      return;
    }

    state.clinic = clinicResult.data;
    state.profile = profileResult.data;
    await refreshClinicLogo();
    state.notice = 'Perfil da clínica atualizado.';
    state.error = '';
  } catch (error) {
    console.error('Falha ao salvar perfil da clínica.', error);
    state.error = error.message || 'Não foi possível salvar o perfil. Confira sua conexão e tente novamente.';
  } finally {
    state.busy = false;
    render();
  }
}
async function saveSettings(form) {
  const data = new FormData(form);
  const weekStartsOn = Number(data.get('weekStartsOn'));
  const defaultAppointmentMinutes = Number(data.get('defaultAppointmentMinutes'));
  const defaultAppointmentType = String(data.get('defaultAppointmentType') || 'consultation');
  if (![0, 1].includes(weekStartsOn) || ![15, 30, 45, 60, 90, 120].includes(defaultAppointmentMinutes) || !Object.prototype.hasOwnProperty.call(appointmentTypes, defaultAppointmentType)) {
    return formMessage(form, 'Confira as preferências da agenda e tente novamente.', 'error');
  }
  state.busy = true; render();
  const result = await supabase.from('exo_clinics').update({
    week_starts_on: weekStartsOn,
    default_appointment_minutes: defaultAppointmentMinutes,
    default_appointment_type: defaultAppointmentType,
    updated_at: new Date().toISOString(),
  }).eq('id', state.clinic.id).select().single();
  state.busy = false;
  if (result.error) {
    state.error = 'Não foi possível salvar as configurações da agenda. Confira sua conexão e tente novamente.';
  } else {
    state.clinic = result.data;
    state.notice = 'Configurações da agenda salvas.';
    state.error = '';
  }
  render();
}

async function setPatientStatus(status) {
  if (!state.selectedPatient) return;
  const result = await supabase.from('exo_patients').update({ status, updated_at: new Date().toISOString() }).eq('id', state.selectedPatient.id).eq('clinic_id', state.clinic.id).select().single();
  if (result.error) { showToast(patientLimitMessage(result.error) || 'Não foi possível atualizar o status do paciente.'); return; }
  state.selectedPatient = result.data;
  state.notice = status === 'archived' ? 'Paciente arquivado. Você pode reativá-lo quando necessário.' : 'Paciente reativado.';
  await loadRecords();
  await syncPatientAddonQuantity();
  await loadBilling();
  render();
}

async function saveClinicalRecord(form) {
  const data = new FormData(form);
  const consentStatus = String(data.get('consentStatus') || 'pending');
  const record = {
    clinic_id: state.clinic.id, patient_id: state.selectedPatient.id,
    medical_history: String(data.get('medicalHistory') || '').trim(), allergies: String(data.get('allergies') || '').trim(),
    medications: String(data.get('medications') || '').trim(), clinical_notes: String(data.get('clinicalNotes') || '').trim(),
    consent_status: consentStatus, consent_recorded_at: consentStatus === 'recorded' ? (state.clinicalRecord?.consent_recorded_at || new Date().toISOString()) : null,
    updated_by: state.user.id, updated_at: new Date().toISOString(),
  };
  const result = await supabase.from('exo_patient_clinical_records').upsert(record, { onConflict: 'patient_id' }).select().single();
  if (result.error) { formMessage(form, 'Não foi possível salvar o prontuário. Revise os campos e tente novamente.', 'error'); return; }
  state.clinicalRecord = result.data;
  showToast('Prontuário atualizado.');
}

async function saveFollowUp(form) {
  const data = new FormData(form);
  const title = String(data.get('title') || '').trim();
  const dueAt = String(data.get('dueAt') || '');
  if (title.length < 2 || !dueAt || new Date(dueAt) < new Date(Date.now() - 60_000)) return formMessage(form, 'Informe o motivo e uma data futura para o retorno.', 'error');
  const result = await supabase.from('exo_follow_ups').insert({ clinic_id: state.clinic.id, patient_id: state.selectedPatient.id, title, due_at: new Date(dueAt).toISOString(), note: String(data.get('note') || '').trim(), created_by: state.user.id }).select().single();
  if (result.error) { formMessage(form, 'Não foi possível agendar. Tente novamente.', 'error'); return; }
  form.reset(); await loadRecords(); await loadPatientContext(state.selectedPatient); render(); showToast('Retorno agendado.');
}

async function saveAppointment(form) {
  const data = new FormData(form);
  const title = String(data.get('title') || '').trim();
  const startsAt = new Date(String(data.get('startsAt') || ''));
  const endsAt = new Date(String(data.get('endsAt') || ''));
  const patientId = String(data.get('patientId') || '') || null;
  const caseId = String(data.get('caseId') || '') || null;
  if (title.length < 2 || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) return formMessage(form, 'Confira o motivo, o início e o término do agendamento.', 'error');
  if ((endsAt - startsAt) > 12 * 60 * 60 * 1000) return formMessage(form, 'O agendamento não pode ultrapassar 12 horas.', 'error');
  const relatedCase = caseId ? state.cases.find((item) => item.id === caseId) : null;
  if (caseId && (!patientId || relatedCase?.patient_id !== patientId)) return formMessage(form, 'O caso selecionado precisa pertencer ao paciente vinculado.', 'error');
  const existing = state.appointments.find((item) => item.id === form.dataset.id);
  const payload = { patient_id: patientId, case_id: caseId, title, appointment_type: String(data.get('appointmentType') || 'consultation'), starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(), notes: String(data.get('notes') || '').trim(), updated_at: new Date().toISOString() };
  const query = existing
    ? supabase.from('exo_appointments').update(payload).eq('id', existing.id).eq('clinic_id', state.clinic.id)
    : supabase.from('exo_appointments').insert({ ...payload, clinic_id: state.clinic.id, created_by: state.user.id });
  const result = await query.select().single();
  if (result.error) { formMessage(form, 'Não foi possível salvar o agendamento. Confira se o paciente pertence à clínica.', 'error'); return; }
  state.modal = null; state.agendaOffset = Math.round((clinicWeekStart(startsAt) - clinicWeekStart(new Date())) / (7 * 86400000));
  await loadRecords(); render(); showToast(existing ? 'Agendamento atualizado.' : 'Agendamento criado.');
}

async function setAppointmentStatus(id, status) {
  if (!Object.hasOwn(appointmentStatuses, status)) return;
  const result = await supabase.from('exo_appointments').update({ status, updated_at: new Date().toISOString() }).eq('id', id).eq('clinic_id', state.clinic.id).select().single();
  if (result.error) { showToast('Não foi possível atualizar o agendamento.'); return; }
  state.appointments = state.appointments.map((item) => item.id === id ? result.data : item); render();
}

async function setProductionStage(id, productionStage) {
  if (!Object.hasOwn(productionStages, productionStage)) return;
  const result = await supabase.from('exo_cases').update({ production_stage: productionStage, updated_at: new Date().toISOString() }).eq('id', id).eq('clinic_id', state.clinic.id).select().single();
  if (result.error) { showToast('Não foi possível mover o caso de etapa.'); return; }
  state.cases = state.cases.map((item) => item.id === id ? result.data : item);
  if (state.selectedPatient) await loadPatientContext(state.selectedPatient);
  render();
}

async function setFollowUpStatus(id, status) {
  const result = await supabase.from('exo_follow_ups').update({ status, updated_at: new Date().toISOString() }).eq('id', id).eq('clinic_id', state.clinic.id).select().single();
  if (result.error) { showToast('Não foi possível atualizar o retorno.'); return; }
  await loadRecords(); await loadPatientContext(state.selectedPatient); render();
}

async function addCaseNote(form) {
  const note = String(new FormData(form).get('note') || '').trim();
  if (note.length < 2) return formMessage(form, 'Escreva uma observação antes de registrar.', 'error');
  const result = await supabase.from('exo_case_events').insert({ clinic_id: state.clinic.id, case_id: form.dataset.id, event_type: 'note', title: 'Observação adicionada', details: note, actor_id: state.user.id });
  if (result.error) { formMessage(form, 'Não foi possível registrar a observação.', 'error'); return; }
  await loadPatientContext(state.selectedPatient); render();
}

async function setCaseStatus(id, status) {
  const result = await supabase.from('exo_cases').update({ status, updated_at: new Date().toISOString() }).eq('id', id).eq('clinic_id', state.clinic.id).select().single();
  if (result.error) { showToast('Não foi possível atualizar a etapa do caso.'); return; }
  await loadRecords(); await loadPatientContext(state.selectedPatient); render();
}

async function uploadCaseFiles(input) {
  const caseId = input.dataset.caseId;
  const caseRecord = state.cases.find((item) => item.id === caseId);
  if (caseRecord && !await hasPatientBillingAccess(caseRecord.patient_id)) {
    showToast('Este caso precisa de um acesso vigente para receber arquivos. Confira a situação da clínica em Cobrança.');
    input.value = '';
    return;
  }
  const files = [...(input.files || [])];
  if (!files.length) return;
  const allowed = /\.(stl|dcm|dicom|pdf|jpe?g|png|webp)$/i;
  const invalid = files.find((file) => !allowed.test(file.name) || file.name.toLowerCase().endsWith('.r3d') || file.size > 50 * 1024 * 1024);
  if (invalid) { showToast(`Arquivo não aceito: ${invalid.name}. Use STL, DICOM, PDF ou imagem de até 50 MB.`); input.value = ''; return; }
  input.disabled = true;
  try {
    if (!EXO_R2_API_URL) throw new Error('O armazenamento R2 não está configurado.');
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !session) throw new Error('Entre novamente para anexar arquivos.');
    for (const file of files) {
      const safeName = file.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-80).replace(/^\.+/, '') || 'arquivo';
      const hashBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      const sha256 = [...hashBytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      let asset = (state.caseFiles[caseId] || []).find((entry) => entry.storage_provider === 'r2' && entry.storage_status === 'pending' && entry.file_name === file.name && entry.byte_size === file.size && entry.sha256 === sha256);
      if (!asset) {
        const path = `${state.clinic.id}/${caseId}/${crypto.randomUUID()}-${safeName}`;
        const assetType = /\.stl$/i.test(file.name) ? 'stl' : /\.(dcm|dicom)$/i.test(file.name) ? 'dicom' : /\.pdf$/i.test(file.name) ? 'report' : 'other';
        const { data, error } = await supabase.from('exo_case_assets').insert({ clinic_id: state.clinic.id, case_id: caseId, asset_type: assetType, object_path: path, storage_provider: 'r2', storage_status: 'pending', file_name: file.name, byte_size: file.size, mime_type: file.type || null, sha256 }).select('id,case_id,asset_type,object_path,storage_provider,storage_status,file_name,byte_size,sha256,created_at').single();
        if (error) throw error;
        asset = data;
      }
      const existingObject = await r2Request(`/v1/cases/${caseId}/objects?path=${encodeURIComponent(asset.object_path)}`, { method: 'HEAD' }, session).catch(() => null);
      if (!existingObject) await uploadCaseObject(asset.object_path, file, session);
      const { error } = await supabase.from('exo_case_assets').update({ storage_status: 'available' }).eq('id', asset.id).eq('clinic_id', state.clinic.id).eq('case_id', caseId);
      if (error) throw error;
    }
    await loadPatientContext(state.selectedPatient); render(); showToast(`${files.length} arquivo${files.length === 1 ? '' : 's'} armazenado${files.length === 1 ? '' : 's'} no R2.`);
  } catch (error) {
    console.error('Falha ao anexar arquivos ao caso.', error);
    showToast(error.message || 'Falha ao anexar arquivo.');
    await loadPatientContext(state.selectedPatient); render();
  } finally { input.disabled = false; input.value = ''; }
}

function r2FileRequest(path, options, session) {
  return fetch(`${EXO_R2_API_URL.replace(/\/$/, '')}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_PUBLISHABLE_KEY, ...(options?.headers || {}) },
  }).then(async (response) => {
    if (!response.ok) {
      const payload = await response.text().catch(() => '');
      let detail = payload;
      try { detail = JSON.parse(payload)?.error || payload; } catch {}
      throw new Error(detail || `Falha no armazenamento (${response.status}).`);
    }
    return response;
  });
}

async function r2Request(path, options, session) {
  return r2FileRequest(path, options, session);
}

async function uploadCaseObject(path, file, session) {
  const base = `/v1/cases/${encodeURIComponent(path.split('/')[1])}/multipart?path=${encodeURIComponent(path)}&contentType=${encodeURIComponent(file.type || 'application/octet-stream')}&bytes=${file.size}`;
  const init = await r2FileRequest(base, { method: 'POST' }, session);
  const { uploadId } = await init.json();
  const parts = [];
  try {
    const chunkSize = 16 * 1024 * 1024;
    for (let offset = 0, partNumber = 1; offset < file.size; offset += chunkSize, partNumber += 1) {
      const chunk = file.slice(offset, Math.min(offset + chunkSize, file.size));
      const part = await r2FileRequest(`${base}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}`, { method: 'PUT', body: chunk }, session);
      parts.push(await part.json());
    }
    await r2FileRequest(`${base}&uploadId=${encodeURIComponent(uploadId)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parts }) }, session);
  } catch (error) {
    await r2FileRequest(`${base}&uploadId=${encodeURIComponent(uploadId)}`, { method: 'DELETE' }, session).catch(() => {});
    throw error;
  }
}

async function downloadCaseFile(caseId, assetId) {
  const file = state.caseFiles[caseId]?.find((item) => item.id === assetId);
  if (!file) return;
  try {
    const response = file.storage_provider === 'r2'
      ? await r2FileRequest(`/v1/cases/${caseId}/objects?path=${encodeURIComponent(file.object_path)}`, {}, (await supabase.auth.getSession()).data.session)
      : await fetch(file.url);
    if (!response.ok) throw new Error('Não foi possível baixar este arquivo.');
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a'); anchor.href = objectUrl; anchor.download = file.name; anchor.rel = 'noopener'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (error) { showToast(error.message || 'Não foi possível baixar este arquivo.'); }
}

function printPatientReport() {
  const patient = state.selectedPatient;
  if (!patient) return;
  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) { showToast('Permita a abertura da janela para imprimir o resumo.'); return; }
  printWindow.opener = null;
  const rows = state.cases.filter((item) => item.patient_id === patient.id).map((item) => `<tr><td>${esc(item.title)}</td><td>${esc(statusLabel(item.status))}</td><td>${esc(({upper:'Superior',lower:'Inferior',both:'Ambas'})[item.arch] || item.arch)}</td><td>${dateLabel(item.updated_at || item.created_at)}</td></tr>`).join('');
  printWindow.document.write(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Resumo clínico</title><style>body{font:14px Arial,sans-serif;color:#211713;margin:36px}h1{font-size:24px}h2{font-size:16px;margin-top:28px}p,td,th{line-height:1.55}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid #ccc;padding:8px}small{color:#66574f}@media print{body{margin:18mm}}</style><h1>Resumo do paciente</h1><p>${esc(patient.full_name)} · ${esc(patient.record_code || 'Sem código interno')}</p><p>Telefone: ${esc(phoneLabel(patient.phone))} · Nascimento: ${dateLabel(patient.birth_date)}</p><h2>Prontuário</h2><p><b>Histórico médico</b><br>${esc(state.clinicalRecord?.medical_history || 'Não informado')}</p><p><b>Alergias</b><br>${esc(state.clinicalRecord?.allergies || 'Não informado')}</p><p><b>Medicamentos</b><br>${esc(state.clinicalRecord?.medications || 'Não informado')}</p><p><b>Observações</b><br>${esc(state.clinicalRecord?.clinical_notes || 'Não informado')}</p><h2>Casos</h2><table><thead><tr><th>Caso</th><th>Etapa</th><th>Arcada</th><th>Atualizado</th></tr></thead><tbody>${rows || '<tr><td colspan="4">Nenhum caso cadastrado</td></tr>'}</tbody></table><p><small>Resumo administrativo gerado pela central. Não constitui validação clínica nem substitui o prontuário oficial.</small></p></html>`);
  printWindow.document.close();
  setTimeout(() => {
    try { printWindow.focus(); printWindow.print(); } catch {}
  }, 150);
}

async function handleAction(button, domEvent) {
  const action = button.dataset.action;
  if (action === 'settings-tab') { state.settingsTab = ['system', 'agenda', 'appearance'].includes(button.dataset.tab) ? button.dataset.tab : 'system'; render(); root.querySelector('[data-action="settings-tab"][data-tab="' + state.settingsTab + '"]')?.focus(); }
  if (action === 'auth-mode') { state.authMode = button.dataset.mode; state.notice = ''; render(); root.querySelector('#authEmail')?.focus(); }
  if (action === 'toggle-password') { const input = document.getElementById(button.getAttribute('aria-controls')); if (input) { input.type = input.type === 'password' ? 'text' : 'password'; button.textContent = input.type === 'password' ? 'Mostrar' : 'Ocultar'; } }
  if (action === 'navigate') { state.page = button.dataset.page; state.selectedPatient = null; state.notice = ''; state.search = ''; render(); }
  if (action === 'billing-plan') await launchBillingCheckout('subscription', { plan_key: button.dataset.plan });
  if (action === 'billing-on-demand' || action === 'billing-retention') {
    const patientId = root.querySelector('#billingPatient')?.value;
    if (!patientId) { showToast('Selecione um paciente ativo.'); return; }
    await launchBillingCheckout(action === 'billing-on-demand' ? 'on_demand' : 'retention', { patient_id: patientId });
  }
  if (action === 'billing-portal') await openBillingPortal();
  if (action === 'retention-portal') await openBillingPortal(button.dataset.id);
  if (action === 'new-patient') { state.modal = { type: 'patient' }; render(); root.querySelector('#patientFullName')?.focus(); }
  if (action === 'open-patient') { state.selectedPatient = state.patients.find((item) => item.id === button.dataset.id) || null; state.page = 'patient-detail'; state.notice = ''; render(); await loadPatientContext(state.selectedPatient); render(); }
  if (action === 'open-exoarc') {
    const patient = state.patients.find((item) => item.id === button.dataset.id);
    if (!patient) return;
    if (!await hasPatientBillingAccess(patient.id)) {
      state.page = 'billing';
      state.selectedPatient = null;
      state.notice = `Para abrir o ExoArc para ${patientDisplayName(patient)}, ative um plano mensal ou contrate o On Demand.`;
      state.noticeKind = 'error';
      render();
      return;
    }
    try { sessionStorage.setItem('exoArcPatientLaunch', JSON.stringify({ patientId: patient.id, issuedAt: Date.now() })); } catch { state.notice = 'Não foi possível liberar o editor neste navegador.'; state.noticeKind = 'error'; render(); return; }
    location.assign(`./index.html?patient=${encodeURIComponent(patient.id)}`);
  }
  if (action === 'back-to-patients') { state.page = 'patients'; state.selectedPatient = null; state.notice = ''; render(); }
  if (action === 'edit-patient') { state.modal = { type: 'patient', patient: state.selectedPatient }; render(); root.querySelector('#patientFullName')?.focus(); }
  if (action === 'archive-patient') { if (window.confirm('Arquivar este paciente? O histórico será mantido e poderá ser reativado.')) await setPatientStatus('archived'); }
  if (action === 'restore-patient') await setPatientStatus('active');
  if (action === 'new-case') {
    if (state.selectedPatient && !await hasPatientBillingAccess(state.selectedPatient.id)) {
      state.notice = 'Ative um plano mensal ou contrate o On Demand em Cobrança antes de criar um novo caso.';
      state.noticeKind = 'error';
      render();
      return;
    }
    state.modal = { type: 'case', patient: state.selectedPatient };
    render();
    root.querySelector('#caseTitle')?.focus();
  }
  if (action === 'edit-case') { const item = state.cases.find((entry) => entry.id === button.dataset.id); const patient = item && state.patients.find((entry) => entry.id === item.patient_id); if (item && patient) { state.selectedPatient = patient; state.modal = { type: 'case', patient, case: item }; render(); root.querySelector('#caseTitle')?.focus(); } }
  if (action === 'new-appointment') { state.modal = { type: 'appointment', patient: state.page === 'patient-detail' ? state.selectedPatient : null }; render(); root.querySelector('#appointmentTitle')?.focus(); }
  if (action === 'edit-appointment') { const appointment = state.appointments.find((item) => item.id === button.dataset.id); if (appointment) { const patient = state.patients.find((entry) => entry.id === appointment.patient_id) || null; state.modal = { type: 'appointment', appointment, patient }; render(); root.querySelector('#appointmentTitle')?.focus(); } }
  if (action === 'agenda-shift') { state.agendaOffset += Number(button.dataset.delta || 0); render(); }
  if (action === 'agenda-today') { state.agendaOffset = 0; render(); }
  if (action === 'close-modal') { if (button.classList.contains('modal-backdrop') && button !== domEvent?.target) return; state.modal = null; render(); }
  if (action === 'patient-filter') { state.filter = button.dataset.filter; render(); }
  if (action === 'load-more') { await loadRecords({ append: true }); render(); }
  if (action === 'complete-followup') await setFollowUpStatus(button.dataset.id, 'completed');
  if (action === 'cancel-followup') await setFollowUpStatus(button.dataset.id, 'canceled');
  if (action === 'download-file') await downloadCaseFile(button.dataset.id, button.dataset.assetId);
  if (action === 'print-report') printPatientReport();
  if (action === 'signout') { sessionStorage.removeItem('exoArcPatientLaunch'); await supabase.auth.signOut(); state.user = null; state.profile = null; state.clinic = null; state.patients = []; state.cases = []; state.followUps = []; state.clinicalRecord = null; state.caseEvents = []; state.caseFiles = {}; state.billing = null; state.onDemandPurchases = []; state.page = 'overview'; state.notice = ''; state.error = ''; state.authMode = 'login'; state.mfaFactorId = ''; state.mfaQrCode = ''; state.mfaSecret = ''; activeWorkspaceId = ''; workspacePromise = null; render(); }
}

root.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (button) await handleAction(button, event);
});

root.addEventListener('input', (event) => {
  if (event.target.matches('[data-search]')) {
    state.search = event.target.value;
    const cursor = event.target.selectionStart;
    render();
    const replacement = root.querySelector('[data-search]');
    replacement?.focus();
    replacement?.setSelectionRange(cursor, cursor);
  }
});

root.addEventListener('change', async (event) => {
  if (event.target.id === 'interfaceTheme' && event.target.value !== document.documentElement.dataset.theme) root.querySelector('[data-theme-toggle]')?.click();
  if (event.target.matches('[data-filter-cases]')) {
    const patientId = event.target.value;
    const caseSelect = root.querySelector('#appointmentCase');
    if (caseSelect) { caseSelect.value = ''; caseSelect.disabled = !patientId; [...caseSelect.options].forEach((option) => { if (option.dataset.patient) option.hidden = option.dataset.patient !== patientId; }); }
  }
  if (event.target.matches('[data-action="case-status"]')) await setCaseStatus(event.target.dataset.id, event.target.value);
  if (event.target.matches('[data-action="production-stage"]')) await setProductionStage(event.target.dataset.id, event.target.value);
  if (event.target.matches('[data-action="appointment-status"]')) await setAppointmentStatus(event.target.dataset.id, event.target.value);
  if (event.target.matches('[data-case-file]')) await uploadCaseFiles(event.target);
});

root.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.form === 'auth') await submitAuth(form);
  if (form.dataset.form === 'mfa') await submitMfa(form);
  if (form.dataset.form === 'onboarding') await saveOnboarding(form);
  if (form.dataset.form === 'patient') await savePatient(form);
  if (form.dataset.form === 'case') await saveCase(form);
  if (form.dataset.form === 'appointment') await saveAppointment(form);
  if (form.dataset.form === 'clinical-record') await saveClinicalRecord(form);
  if (form.dataset.form === 'followup') await saveFollowUp(form);
  if (form.dataset.form === 'case-note') await addCaseNote(form);
  if (form.dataset.form === 'clinic-profile') await saveClinicProfile(form);
  if (form.dataset.form === 'settings') await saveSettings(form);
});

root.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.modal) { state.modal = null; render(); }
  if (event.target.matches('[data-action="settings-tab"]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const tabs = [...root.querySelectorAll('[data-action="settings-tab"]')];
    const current = tabs.indexOf(event.target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
    tabs[next]?.click();
  }
  if (event.key === 'Enter' && event.target.matches('[data-search]')) event.preventDefault();
});

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') {
    state.authMode = 'reset'; state.user = session?.user || null; state.notice = ''; render(); return;
  }
  if (!session) {
    state.user = null; state.profile = null; state.clinic = null; activeWorkspaceId = ''; workspacePromise = null;
    render(); return;
  }
  state.user = session.user;
  queueMicrotask(() => continueSecureSession(session.user));
});

async function initialize() {
  const query = new URLSearchParams(window.location.search);
  if (query.get('view') === 'billing' || query.has('billing')) state.page = 'billing';
  if (query.get('billing') === 'success') {
    state.notice = 'Pagamento concluído. O status será atualizado após a confirmação da Stripe.';
    state.noticeKind = 'success';
  } else if (query.get('billing') === 'cancel') {
    state.notice = 'Checkout cancelado. Nenhuma cobrança foi concluída.';
    state.noticeKind = 'info';
  }
  state.busy = true; render();
  const { data, error } = await supabase.auth.getSession();
  state.busy = false;
  if (error) {
    state.notice = 'Não foi possível iniciar sua sessão. Atualize a página e tente novamente.';
    state.noticeKind = 'error';
    render();
    return;
  }
  if (data.session?.user) {
    state.user = data.session.user;
    await continueSecureSession(data.session.user);
  } else {
    const flow = new URLSearchParams(window.location.search).get('flow');
    state.authMode = flow === 'recovery' ? 'reset' : 'login';
    render();
  }
}

render();
initialize();
