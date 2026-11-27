import type { ReaLead } from './bridge';
import { CRM_URL, clearSession, getSession, loadLead, setMode } from './bridge';
import './panel.scss';

type Tab = 'lead' | 'ai' | 'pay';

type PanelState = {
  open: boolean;
  tab: Tab;
  peerId: string | null;
  lead: ReaLead | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
};

const state: PanelState = {
  open: false,
  tab: 'lead',
  peerId: null,
  lead: null,
  loading: false,
  busy: false,
  error: null,
};

let panel: HTMLElement | null = null;
let body: HTMLElement | null = null;
let tabsHost: HTMLElement | null = null;
let fab: HTMLButtonElement | null = null;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

function when(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(
      new Date(iso),
    );
  } catch {
    return iso;
  }
}

function usd(cents: number): string {
  return money(cents, 'USD');
}

function chips(values: string[], empty: string): string {
  if (!values.length) return `<span class="rea-muted">${esc(empty)}</span>`;
  return values.map((value) => `<span class="rea-chip">${esc(value)}</span>`).join('');
}

function statusClass(status: string): string {
  if (status === 'paid') return 'rea-chip rea-ok';
  if (status === 'pending') return 'rea-chip rea-warn';
  return 'rea-chip rea-muted-chip';
}

function profileRows(profile: Record<string, unknown>): string {
  const rows = Object.entries(profile)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .slice(0, 8);
  if (!rows.length) return '';
  return `<div class="rea-kv">${rows
    .map(
      ([key, value]) =>
        `<span>${esc(key)}</span><strong>${esc(String(value))}</strong>`,
    )
    .join('')}</div>`;
}

function renderTabs(): void {
  if (!tabsHost) return;
  const labels: [Tab, string][] = [
    ['lead', 'Lead'],
    ['ai', 'IA'],
    ['pay', 'Pagamentos'],
  ];
  tabsHost.innerHTML = labels
    .map(
      ([tab, label]) =>
        `<button type="button" class="rea-tab${state.tab === tab ? ' is-active' : ''}" data-action="tab:${tab}">${label}</button>`,
    )
    .join('');
}

function renderBodyLead(lead: ReaLead): string {
  const conversation = lead.conversation;
  const summary = conversation?.summary
    ? `<div class="rea-block"><h4>Resumo da IA</h4><p>${esc(conversation.summary)}</p></div>`
    : '';
  const notes = lead.notes.length
    ? `<div class="rea-block"><h4>Notas</h4>${lead.notes
        .map(
          (note) =>
            `<div class="rea-note"><p>${esc(note.body)}</p><span>${esc(note.author)} · ${when(note.createdAt)}</span></div>`,
        )
        .join('')}</div>`
    : '';
  const paid = lead.orders.filter((order) => order.status === 'paid').length;

  return `
    <div class="rea-name-row">
      <strong>${esc(lead.displayName)}</strong>
      <span class="rea-chip">${esc(lead.stage)}</span>
      ${lead.optOut ? '<span class="rea-chip rea-warn">opt-out</span>' : ''}
    </div>
    <div class="rea-meta">Telegram · desde ${when(lead.firstSeenAt)} · ${
      lead.language ? esc(lead.language.toUpperCase()) : 'idioma ?'
    }</div>
    <div class="rea-block"><h4>Etiquetas</h4><div class="rea-chips">${chips(lead.tags, 'sem etiquetas')}</div></div>
    ${profileRows(lead.profile)}
    <div class="rea-block"><h4>Compras</h4><p>${paid} pedido(s) pago(s) · ${usd(lead.paidUsdCents)}</p></div>
    ${summary}
    ${notes}
  `;
}

function renderBodyAi(lead: ReaLead): string {
  const conversation = lead.conversation;
  if (!conversation) {
    return '<p class="rea-empty">Este lead ainda não tem conversa no CRM.</p>';
  }
  const iaActive = conversation.mode === 'ai';
  const followUp =
    conversation.followUpState === 'ACTIVE' ? 'follow-up ativo' : 'follow-up pausado';
  return `
    <div class="rea-mode ${iaActive ? 'is-ai' : 'is-human'}">
      <strong>${iaActive ? 'IA respondendo' : 'Humano no controle'}</strong>
      <span>${iaActive ? 'A IA responde automaticamente.' : esc(conversation.assignedName ?? 'Assumido pela equipe')}</span>
    </div>
    <div class="rea-chips"><span class="rea-chip">${followUp}</span><span class="rea-chip">${esc(conversation.status)}</span></div>
    <div class="rea-actions">
      <button type="button" class="rea-btn" data-action="mode:human" ${state.busy || !iaActive ? 'disabled' : ''}>Assumir conversa</button>
      <button type="button" class="rea-btn rea-btn-ghost" data-action="mode:ai" ${state.busy || iaActive ? 'disabled' : ''}>Devolver para a IA</button>
    </div>
    <div class="rea-meta">Última resposta da IA: ${when(conversation.lastAiMessageAt)}</div>
    <div class="rea-meta">Última mensagem: ${when(conversation.lastMessageAt)}</div>
  `;
}

function renderBodyPay(lead: ReaLead): string {
  const payment = lead.conversation?.paymentStatus;
  const chip = payment
    ? `<span class="${payment === 'paid' ? 'rea-chip rea-ok' : 'rea-chip rea-warn'}">${payment === 'paid' ? 'pagamento confirmado' : 'pagamento pendente'}</span>`
    : '<span class="rea-muted">sem cobrança em aberto</span>';

  if (!lead.orders.length) {
    return `<div class="rea-block"><h4>Status</h4><div class="rea-chips">${chip}</div></div>
      <p class="rea-empty">Nenhum pedido registrado para este lead.</p>`;
  }

  return `
    <div class="rea-block"><h4>Status</h4><div class="rea-chips">${chip}</div></div>
    <div class="rea-total">Total pago <strong>${usd(lead.paidUsdCents)}</strong></div>
    <div class="rea-orders">${lead.orders
      .map(
        (order) => `
        <div class="rea-order">
          <div><strong>${esc(order.productName ?? 'Pedido')}</strong><span>${when(order.createdAt)}</span></div>
          <div class="rea-order-right">
            <span>${money(order.amountCents, order.currency)}</span>
            <span class="${statusClass(order.status)}">${esc(order.status)}</span>
          </div>
        </div>`,
      )
      .join('')}</div>
  `;
}

function renderBody(): void {
  if (!body) return;
  const session = getSession();

  if (!session) {
    body.innerHTML = `
      <div class="rea-empty-box">
        <p><strong>Painel desconectado.</strong></p>
        <p>Abra esta página pelo botão <em>Telegram</em> no Nexo para conectar seu login.</p>
        <a class="rea-btn" href="${CRM_URL}/login" target="_blank" rel="noreferrer">Abrir o Nexo</a>
      </div>`;
    return;
  }

  if (state.loading) {
    body.innerHTML = '<p class="rea-empty">Carregando lead…</p>';
    return;
  }

  if (state.error) {
    body.innerHTML = `
      <div class="rea-empty-box">
        <p class="rea-error">${esc(state.error)}</p>
        <button type="button" class="rea-btn" data-action="refresh">Tentar de novo</button>
      </div>`;
    return;
  }

  if (!state.peerId) {
    body.innerHTML = '<p class="rea-empty">Abra uma conversa direta para ver o lead.</p>';
    return;
  }

  if (!state.lead) {
    body.innerHTML = `
      <p class="rea-empty">Este contato ainda não está no CRM.</p>
      <p class="rea-meta">A primeira mensagem recebida cria o lead automaticamente.</p>
      <button type="button" class="rea-btn" data-action="refresh">Atualizar</button>`;
    return;
  }

  if (state.tab === 'ai') body.innerHTML = renderBodyAi(state.lead);
  else if (state.tab === 'pay') body.innerHTML = renderBodyPay(state.lead);
  else body.innerHTML = renderBodyLead(state.lead);
}

function render(): void {
  if (!panel) return;
  panel.classList.toggle('is-open', state.open);
  fab?.classList.toggle('is-open', state.open);
  renderTabs();

  const session = getSession();
  const identity = panel.querySelector('.rea-identity');
  if (identity) {
    identity.innerHTML = session
      ? `<span>${esc(session.operator.name ?? session.operator.email)}</span><span>${esc(session.workspace.name)}</span>`
      : '<span>sem sessão Nexo</span>';
  }

  const refreshButton = panel.querySelector('[data-action="refresh-top"]') as HTMLElement | null;
  if (refreshButton) refreshButton.classList.toggle('is-hidden', !session);

  renderBody();
}

async function refresh(): Promise<void> {
  const session = getSession();
  if (!session) {
    render();
    return;
  }
  if (!state.peerId) {
    state.lead = null;
    state.loading = false;
    state.error = null;
    render();
    return;
  }
  state.loading = true;
  state.error = null;
  render();
  try {
    const { lead } = await loadLead(state.peerId);
    state.lead = lead;
  } catch (error) {
    state.lead = null;
    state.error = error instanceof Error ? error.message : 'Falha ao carregar o lead';
    if (!getSession()) clearSession();
  } finally {
    state.loading = false;
    render();
  }
}

async function takeover(mode: 'human' | 'ai'): Promise<void> {
  if (!state.peerId || state.busy) return;
  state.busy = true;
  state.error = null;
  render();
  try {
    const { conversation } = await setMode(state.peerId, mode);
    if (state.lead?.conversation) {
      state.lead = {
        ...state.lead,
        conversation: {
          ...state.lead.conversation,
          mode: conversation.mode,
          status: conversation.status,
          assignedName: conversation.assignedName,
        },
      };
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Falha ao alterar a conversa';
  } finally {
    state.busy = false;
    render();
  }
}

export function setPeer(peerId: string | null): void {
  if (state.peerId === peerId) return;
  state.peerId = peerId;
  state.lead = null;
  state.error = null;
  if (state.open) void refresh();
}

export function mountPanel(): void {
  if (panel) return;

  panel = document.createElement('aside');
  panel.className = 'rea-panel';
  panel.innerHTML = `
    <header class="rea-head">
      <span class="rea-mark">N</span>
      <div class="rea-head-text"><strong>Nexo</strong><div class="rea-identity"></div></div>
      <button type="button" class="rea-icon-btn" data-action="refresh-top" aria-label="Atualizar">⟳</button>
      <button type="button" class="rea-icon-btn" data-action="close" aria-label="Fechar">✕</button>
    </header>
    <div class="rea-tabs"></div>
    <div class="rea-body"></div>
    <footer class="rea-foot">
      <a href="${CRM_URL}/dashboard" target="_blank" rel="noreferrer">Abrir o CRM</a>
    </footer>
  `;

  fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'rea-fab';
  fab.setAttribute('aria-label', 'Painel Nexo');
  fab.textContent = 'N';

  document.body.append(panel, fab);

  body = panel.querySelector('.rea-body');
  tabsHost = panel.querySelector('.rea-tabs');

  fab.addEventListener('click', () => {
    state.open = !state.open;
    render();
    if (state.open) void refresh();
  });

  panel.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
    if (!target) return;
    const action = target.dataset.action ?? '';
    if (action === 'close') {
      state.open = false;
      render();
    } else if (action === 'refresh' || action === 'refresh-top') {
      void refresh();
    } else if (action.startsWith('tab:')) {
      state.tab = action.slice(4) as Tab;
      render();
    } else if (action === 'mode:human') {
      void takeover('human');
    } else if (action === 'mode:ai') {
      void takeover('ai');
    }
  });

  render();
}
