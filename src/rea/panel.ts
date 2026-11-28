import {
  CRM_URL,
  clearSession,
  getSession,
  loadFan,
  saveLead,
  sendMessage,
  sendPaymentLink,
  sendPpv,
  sendPpvUpload,
  setMode,
  type ReaFan,
} from './bridge';
import logoUrl from './nexo-fingerprint.svg';
import './panel.scss';

export type ReaPeerInfo = { name: string; username: string | null; photoUrl: string | null };

type Tab = 'info' | 'automation' | 'sales' | 'media';
type ModalKind = 'ppv' | 'link' | null;

type PanelState = {
  open: boolean;
  tab: Tab;
  peerId: string | null;
  info: ReaPeerInfo | null;
  fan: ReaFan | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  modal: ModalKind;
  ppvSource: 'catalog' | 'upload';
  ppvMediaId: string | null;
  ppvFiles: File[];
  ppvPrice: string;
  ppvCurrency: string;
  ppvMethodId: string;
  ppvCaption: string;
  linkTarget: string;
  linkNote: string;
};

const state: PanelState = {
  open: false,
  tab: 'info',
  peerId: null,
  info: null,
  fan: null,
  loading: false,
  busy: false,
  error: null,
  notice: null,
  modal: null,
  ppvSource: 'catalog',
  ppvMediaId: null,
  ppvFiles: [],
  ppvPrice: '',
  ppvCurrency: 'MXN',
  ppvMethodId: '',
  ppvCaption: '',
  linkTarget: '',
  linkNote: '',
};

const CURRENCIES = ['USD', 'MXN', 'COP', 'BRL', 'EUR', 'ARS', 'CLP', 'PEN'];
const STAGES: [string, string][] = [
  ['new', 'Novo'],
  ['qualified', 'Qualificado'],
  ['buyer', 'Comprador'],
  ['vip', 'VIP'],
  ['inactive', 'Inativo'],
];

let panel: HTMLElement | null = null;
let content: HTMLElement | null = null;
let tabsHost: HTMLElement | null = null;
let launcher: HTMLButtonElement | null = null;

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

function usd(cents: number): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toFixed(2)}`;
  }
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
    return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

function inputValue(target: EventTarget | null): string {
  return (target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null)?.value ?? '';
}

function centsFromPrice(raw: string): number | null {
  const normalized = raw.replace(',', '.').replace(/[^\d.]/g, '');
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

function currentLead() {
  return state.fan?.lead ?? null;
}

function conversation() {
  return currentLead()?.conversation ?? null;
}

const TABS: [Tab, string][] = [
  ['info', 'Info'],
  ['automation', 'Automação'],
  ['sales', 'Vendas'],
  ['media', 'Mídia'],
];

function renderTabs(): void {
  if (!tabsHost) return;
  tabsHost.innerHTML = TABS.map(
    ([key, label]) =>
      `<button type="button" class="rea-tab${state.tab === key ? ' is-active' : ''}" data-action="tab:${key}">${label}</button>`,
  ).join('');
}

function profileCard(): string {
  const lead = currentLead();
  const name = state.info?.name ?? lead?.displayName ?? 'Contato';
  const username = state.info?.username ? `@${state.info.username}` : 'sem username público';
  const avatar = state.info?.photoUrl
    ? `<img src="${esc(state.info.photoUrl)}" alt="" data-fallback="${esc(initials(name))}">`
    : initials(name);
  return `
    <div class="rea-section rea-profile">
      <div class="rea-avatar">${avatar}</div>
      <div class="rea-profile-name">
        <strong>${esc(name)}</strong>
        <span>${esc(username)}</span>
      </div>
    </div>`;
}

function metricsRow(): string {
  const insights = state.fan?.insights;
  const cells = [
    ['Total gasto', insights ? usd(insights.totalSpendUsdCents) : '—'],
    ['Compras', insights ? String(insights.purchases) : '—'],
    ['Pedido médio', insights ? usd(insights.avgOrderUsdCents) : '—'],
  ];
  return `<div class="rea-section rea-metrics">${cells
    .map(
      ([label, value]) =>
        `<div class="rea-metric"><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`,
    )
    .join('')}</div>`;
}

function renderInfo(): string {
  const lead = currentLead();
  if (!lead) return '';
  const canWrite = state.fan?.permissions?.canWrite ?? false;
  const stageOptions = STAGES.map(
    ([value, label]) =>
      `<option value="${value}"${lead.stage === value ? ' selected' : ''}>${label}</option>`,
  ).join('');
  const tags = lead.tags.length
    ? lead.tags
        .map(
          (tag) =>
            `<span class="rea-chip">${esc(tag)}<button type="button" data-action="tag:remove:${esc(tag)}" aria-label="Remover ${esc(tag)}">×</button></span>`,
        )
        .join('')
    : '<span class="rea-chip">sem tags</span>';
  return `
    ${profileCard()}
    ${metricsRow()}
    <div class="rea-section">
      <div class="rea-field">
        <label for="rea-stage">Estágio</label>
        <select id="rea-stage" data-field="stage" ${canWrite ? '' : 'disabled'}>${stageOptions}</select>
      </div>
      <div class="rea-field">
        <label>Tags</label>
        <div class="rea-chips">${tags}</div>
        ${
          canWrite
            ? `<div class="rea-row" style="margin-top:6px">
                <input type="text" data-field="tag-input" placeholder="nova-tag" style="flex:1;padding:8px 10px;font-size:12px">
                <button type="button" class="rea-btn" data-action="tag:add">+</button>
              </div>`
            : ''
        }
      </div>
      <div class="rea-field">
        <label for="rea-notes">Memória da IA</label>
        <textarea id="rea-notes" data-field="notes" ${canWrite ? '' : 'disabled'} placeholder="Preferências, histórico, objeções…">${esc(
          String(lead.profile?.kviqbotNotes ?? ''),
        )}</textarea>
        <button type="button" class="rea-btn is-block" data-action="save:notes" ${canWrite ? '' : 'disabled'}>
          Salvar memória
        </button>
      </div>
      <div class="rea-toggle-row" style="margin-top:12px">
        <div class="rea-toggle-text">
          <strong>Não enviar mensagens em massa</strong>
          <span>Opt-out do lead para disparos e follow-ups.</span>
        </div>
        <button type="button" class="rea-switch${lead.optOut ? ' is-on' : ''}" data-action="toggle:optout" aria-label="Alternar opt-out" ${canWrite ? '' : 'disabled'}></button>
      </div>
    </div>`;
}

function renderAutomation(): string {
  const convo = conversation();
  if (!convo) {
    return '<p class="rea-empty">Este lead ainda não tem conversa no CRM.</p>';
  }
  const iaActive = convo.mode === 'ai';
  const automations = state.fan?.automations ?? [];
  const scripts = state.fan?.scripts ?? [];
  const flow =
    automations.length > 0
      ? `<div class="rea-field">
          <label for="rea-flow">Fluxo ativo no workspace</label>
          <select id="rea-flow" data-field="flow">
            ${automations
              .map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`)
              .join('')}
          </select>
          <p class="rea-empty">Automações rodam por evento no workspace inteiro; não ficam presas a esta conversa.</p>
        </div>`
      : '<p class="rea-empty">Nenhuma automação ativa no workspace.</p>';
  return `
    <div class="rea-section">
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>IA ativa nesta conversa</strong>
          <span>${iaActive ? 'IA_ATIVA — responde sozinha' : 'HUMAN_ACTIVE — equipe no controle'}</span>
        </div>
        <button type="button" class="rea-switch${iaActive ? ' is-on' : ''}" data-action="toggle:ai" aria-label="Alternar IA" ${state.busy ? 'disabled' : ''}></button>
      </div>
      <div class="rea-actions" style="margin-top:10px">
        <button type="button" class="rea-btn" data-action="mode:human" ${state.busy || !iaActive ? 'disabled' : ''}>Assumir a conversa</button>
        <button type="button" class="rea-btn is-primary" data-action="mode:ai" ${state.busy || iaActive ? 'disabled' : ''}>Devolver para a IA</button>
      </div>
      <div class="rea-section" style="margin-top:12px">
        <span class="rea-badge${iaActive ? ' is-green' : ''}">${iaActive ? 'IA respondendo' : `Humano: ${esc(convo.assignedName ?? 'equipe')}`}</span>
        <span class="rea-badge" style="margin-left:10px">${convo.followUpState === 'ACTIVE' ? 'follow-up ativo' : 'follow-up pausado'}</span>
        ${convo.nextFollowUpAt ? `<p class="rea-empty">Próximo follow-up: ${when(convo.nextFollowUpAt)}</p>` : ''}
      </div>
    </div>
    <div class="rea-section">${flow}</div>
    <div class="rea-section">
      <h3 class="rea-section-title">Scripts rápidos</h3>
      ${
        scripts.length
          ? `<div class="rea-scripts">${scripts
              .slice(0, 8)
              .map(
                (script) =>
                  `<button type="button" data-action="script:${esc(script.id)}" ${state.busy ? 'disabled' : ''}>${esc(script.title)}</button>`,
              )
              .join('')}</div>`
          : '<p class="rea-empty">Nenhuma mensagem pronta. Crie em Mídia → aba Mensagens no CRM.</p>'
      }
    </div>`;
}

function renderSales(): string {
  const insights = state.fan?.insights;
  const canSendPaid = state.fan?.permissions?.canSendPaid ?? false;
  const transactions = (state.fan?.transactions ?? []).slice(0, 5);
  return `
    <div class="rea-section rea-metrics is-two">
      <div class="rea-metric"><strong>${insights ? usd(insights.totalSpendUsdCents) : '—'}</strong><span>Total gasto</span></div>
      <div class="rea-metric"><strong>${insights ? String(insights.purchases) : '—'}</strong><span>PPVs comprados</span></div>
    </div>
    <div class="rea-section">
      <button type="button" class="rea-btn is-primary is-block" data-action="open:ppv" ${canSendPaid ? '' : 'disabled'}>+ Criar PPV agora</button>
      <button type="button" class="rea-btn is-block" style="margin-top:8px" data-action="open:link" ${canSendPaid ? '' : 'disabled'}>Gerar link de pagamento</button>
    </div>
    <div class="rea-section">
      <h3 class="rea-section-title">Últimas 5 transações</h3>
      ${
        transactions.length
          ? `<div class="rea-orders">${transactions
              .map(
                (order) => `
                <div class="rea-order">
                  <div>
                    <strong>${esc(order.productName ?? 'Pedido')}</strong>
                    <span>${when(order.createdAt)}</span>
                  </div>
                  <div class="rea-order-right">
                    <span>${money(order.amountCents, order.currency)}</span>
                    <span class="rea-chip">${esc(order.status)}</span>
                  </div>
                </div>`,
              )
              .join('')}</div>`
          : '<p class="rea-empty">Nenhum pedido registrado para este lead.</p>'
      }
    </div>`;
}

function renderMedia(): string {
  const library = (state.fan?.media?.library ?? []).filter((item) => item.url || item.blurredUrl);
  if (!library.length) {
    return '<p class="rea-empty">Nenhuma mídia recente na biblioteca do CRM.</p>';
  }
  return `
    <div class="rea-section">
      <h3 class="rea-section-title">Últimas mídias do Vault</h3>
      <div class="rea-media-grid">
        ${library
          .map((item) => {
            const src = item.url ?? item.blurredUrl ?? '';
            const isImage = item.type === 'image';
            return `<div class="rea-media-item">
              ${isImage && src ? `<img src="${esc(src)}" alt="${esc(item.title)}" loading="lazy">` : ''}
              <button type="button" data-action="media:send:${esc(item.id)}" ${state.busy ? 'disabled' : ''}>Enviar</button>
            </div>`;
          })
          .join('')}
      </div>
      <p class="rea-empty">Mídia paga não sai por aqui: use Vendas para enviar a prévia com cobrança.</p>
    </div>`;
}

function renderPpvModal(): string {
  const paid = state.fan?.media?.paid ?? [];
  const methods = state.fan?.methods ?? [];
  const gallery =
    state.ppvSource === 'catalog'
      ? paid.length
        ? `<div class="rea-preview">${paid
            .slice(0, 20)
            .map(
              (item) => `
              <button type="button" class="${state.ppvMediaId === item.id ? 'is-selected' : ''}" data-action="ppv:pick:${esc(item.id)}" title="${esc(item.title)}">
                ${item.blurredUrl ? `<img src="${esc(item.blurredUrl)}" alt="">` : ''}
              </button>`,
            )
            .join('')}</div>`
        : '<p class="rea-empty">Nenhuma mídia paga pronta. Use “Do PC” para enviar agora.</p>'
      : `<input class="rea-file" type="file" accept="image/*" multiple data-field="ppv-files"><p class="rea-empty">${
          state.ppvFiles.length ? `${state.ppvFiles.length} foto(s) selecionada(s)` : 'Escolha 1 a 20 fotos do seu PC.'
        }</p>`;
  const currencyOptions = CURRENCIES.map(
    (code) => `<option value="${code}"${state.ppvCurrency === code ? ' selected' : ''}>${code}</option>`,
  ).join('');
  const methodOptions = methods
    .map(
      (method) =>
        `<option value="${esc(method.id)}"${state.ppvMethodId === method.id ? ' selected' : ''}>${esc(method.name)} (${esc(method.currency)})</option>`,
    )
    .join('');
  return `
    <div class="rea-modal">
      <div class="rea-modal-card">
        <div class="rea-modal-head">
          <strong>Criar PPV agora</strong>
          <button type="button" class="rea-icon-btn" data-action="close:modal" aria-label="Fechar">✕</button>
        </div>
        <div class="rea-actions" style="margin-bottom:10px">
          <button type="button" class="rea-btn${state.ppvSource === 'catalog' ? ' is-primary' : ''}" data-action="ppv:source:catalog">Mídia do CRM</button>
          <button type="button" class="rea-btn${state.ppvSource === 'upload' ? ' is-primary' : ''}" data-action="ppv:source:upload">Do PC</button>
        </div>
        ${gallery}
        <div class="rea-field">
          <label for="rea-ppv-price">Preço</label>
          <div class="rea-row">
            <input id="rea-ppv-price" type="text" inputmode="decimal" data-field="ppv-price" value="${esc(state.ppvPrice)}" placeholder="99,00" style="flex:1">
            <select data-field="ppv-currency" style="width:96px">${currencyOptions}</select>
          </div>
        </div>
        <div class="rea-field">
          <label for="rea-ppv-caption">Legenda</label>
          <textarea id="rea-ppv-caption" data-field="ppv-caption" placeholder="Texto que acompanha a prévia">${esc(state.ppvCaption)}</textarea>
        </div>
        <div class="rea-field">
          <label for="rea-ppv-method">Forma de pagamento</label>
          <select id="rea-ppv-method" data-field="ppv-method">
            <option value=""${state.ppvMethodId ? '' : ' selected'}>Padrão da mídia</option>
            ${methodOptions}
          </select>
        </div>
        <button type="button" class="rea-btn is-primary is-block" style="margin-top:12px" data-action="ppv:submit" ${state.busy ? 'disabled' : ''}>
          ${state.busy ? 'Enviando…' : 'Enviar PPV'}
        </button>
      </div>
    </div>`;
}

function renderLinkModal(): string {
  const options = state.fan?.ppv;
  const list: string[] = [];
  for (const item of options?.items ?? []) {
    list.push(`<option value="item:${esc(item.id)}">Item · ${esc(item.title)} — ${money(item.priceCents, item.currency ?? 'BRL')}</option>`);
  }
  for (const bundle of options?.bundles ?? []) {
    list.push(`<option value="bundle:${esc(bundle.id)}">Bundle · ${esc(bundle.title)} (${bundle.itemCount}) — ${money(bundle.priceCents, 'BRL')}</option>`);
  }
  return `
    <div class="rea-modal">
      <div class="rea-modal-card">
        <div class="rea-modal-head">
          <strong>Gerar link de pagamento</strong>
          <button type="button" class="rea-icon-btn" data-action="close:modal" aria-label="Fechar">✕</button>
        </div>
        ${
          list.length
            ? `<div class="rea-field">
                <label for="rea-link-target">Conteúdo do Vault</label>
                <select id="rea-link-target" data-field="link-target">${list.join('')}</select>
              </div>
              <div class="rea-field">
                <label for="rea-link-note">Mensagem antes do link (opcional)</label>
                <textarea id="rea-link-note" data-field="link-note" placeholder="Ex.: escolhi esse pra você…">${esc(state.linkNote)}</textarea>
              </div>
              <button type="button" class="rea-btn is-primary is-block" style="margin-top:12px" data-action="link:submit" ${state.busy ? 'disabled' : ''}>
                ${state.busy ? 'Enviando…' : 'Enviar link'}
              </button>`
            : '<p class="rea-empty">Nenhum conteúdo pago no Vault. Cadastre um item com visibilidade “Pago”.</p>'
        }
      </div>
    </div>`;
}

function renderModal(): string {
  if (state.modal === 'ppv') return renderPpvModal();
  if (state.modal === 'link') return renderLinkModal();
  return '';
}

function renderBody(): void {
  if (!content) return;
  if (!getSession()) {
    content.innerHTML = `
      <div class="rea-empty-box">
        <p><strong>Painel desconectado.</strong></p>
        <p>Abra esta página pelo botão <em>Telegram</em> no Nexo para conectar seu login.</p>
        <a class="rea-btn" href="${CRM_URL}/login" target="_blank" rel="noreferrer">Abrir o Nexo</a>
      </div>`;
    return;
  }
  if (!state.peerId) {
    content.innerHTML = '<p class="rea-empty">Abra uma conversa direta para ver o lead.</p>';
    return;
  }
  if (state.loading) {
    content.innerHTML = '<p class="rea-empty">Carregando dados do lead…</p>';
    return;
  }
  if (state.error) {
    content.innerHTML = `
      <div class="rea-empty-box">
        <p class="rea-error">${esc(state.error)}</p>
        <button type="button" class="rea-btn" data-action="refresh">Tentar de novo</button>
      </div>`;
    return;
  }
  if (!currentLead()) {
    content.innerHTML = `
      <p class="rea-empty">Este contato ainda não está no CRM.</p>
      <p class="rea-empty">A primeira mensagem recebida cria o lead automaticamente.</p>
      <button type="button" class="rea-btn" data-action="refresh">Atualizar</button>`;
    return;
  }
  const notice = state.notice ? `<p class="rea-chip rea-ok" style="margin-bottom:10px">${esc(state.notice)}</p>` : '';
  const tabBody =
    state.tab === 'automation'
      ? renderAutomation()
      : state.tab === 'sales'
        ? renderSales()
        : state.tab === 'media'
          ? renderMedia()
          : renderInfo();
  content.innerHTML = notice + tabBody + renderModal();
}

function render(): void {
  if (!panel) return;
  panel.classList.toggle('is-open', state.open);
  launcher?.classList.toggle('is-open', state.open);
  document.body.classList.toggle('rea-panel-open', state.open);
  renderTabs();
  const identity = panel.querySelector('.rea-identity');
  if (identity) {
    const session = getSession();
    identity.textContent = session ? session.workspace.name : 'sem sessão Nexo';
  }
  renderBody();
}

async function refresh(): Promise<void> {
  if (!getSession()) {
    render();
    return;
  }
  if (!state.peerId) {
    state.fan = null;
    state.loading = false;
    state.error = null;
    render();
    return;
  }
  state.loading = true;
  state.error = null;
  state.notice = null;
  render();
  try {
    const fan = await loadFan(state.peerId);
    state.fan = fan;
    if (fan.lead) {
      const currency = fan.ppv?.items[0]?.currency;
      const paidMedia = fan.media?.paid.find((item) => item.id === state.ppvMediaId);
      if (!state.ppvMethodId && fan.methods?.[0]) state.ppvMethodId = fan.methods[0].id;
      if (paidMedia?.defaultCurrency) state.ppvCurrency = paidMedia.defaultCurrency;
      else if (currency) state.ppvCurrency = currency;
      else if (fan.methods?.[0]) state.ppvCurrency = fan.methods[0].currency;
    }
  } catch (error) {
    state.fan = null;
    state.error = error instanceof Error ? error.message : 'Falha ao carregar o lead';
  } finally {
    state.loading = false;
    render();
  }
}

export function setPeer(peerId: string | null, info?: ReaPeerInfo): void {
  if (info) {
    state.info = info;
    if (panel) render();
    return;
  }
  if (state.peerId === peerId) return;
  state.peerId = peerId;
  state.info = null;
  state.fan = null;
  state.error = null;
  state.notice = null;
  state.modal = null;
  if (state.open) void refresh();
  else render();
}

function setBusy(value: boolean): void {
  state.busy = value;
  render();
}

async function mutate(action: () => Promise<void>, success: string): Promise<void> {
  if (!state.peerId || state.busy) return;
  state.error = null;
  state.notice = null;
  setBusy(true);
  try {
    await action();
    state.notice = success;
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Falha ao executar a ação';
  } finally {
    state.busy = false;
    await refresh();
  }
}

function patchLead(patch: Parameters<typeof saveLead>[1], success: string): Promise<void> {
  const lead = currentLead();
  if (!lead || !state.peerId) return Promise.resolve();
  if (!getSession()) return Promise.resolve();
  state.notice = null;
  return mutate(async () => {
    await saveLead(state.peerId!, patch);
  }, success);
}

async function takeOver(mode: 'human' | 'ai'): Promise<void> {
  if (!state.peerId) return;
  state.error = null;
  state.notice = null;
  setBusy(true);
  try {
    await setMode(state.peerId, mode);
    state.notice = mode === 'ai' ? 'IA devolvida ao comando.' : 'Conversa assumida pela equipe.';
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Falha ao alterar a conversa';
  } finally {
    await refresh();
  }
}

async function runScript(scriptId: string): Promise<void> {
  const script = state.fan?.scripts?.find((item) => item.id === scriptId);
  if (!script || !state.peerId) return;
  await mutate(async () => {
    await sendMessage(state.peerId!, { body: script.body });
  }, `Script enviado: ${script.title}`);
}

async function sendLibraryMedia(mediaId: string): Promise<void> {
  if (!state.peerId) return;
  await mutate(async () => {
    await sendMessage(state.peerId!, { mediaId });
  }, 'Mídia enviada ao Telegram.');
}

function addTag(): void {
  const input = panel?.querySelector('[data-field="tag-input"]') as HTMLInputElement | null;
  const lead = currentLead();
  const tag = (input?.value ?? '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 24);
  if (!lead || !tag || lead.tags.includes(tag)) {
    if (input) input.value = '';
    return;
  }
  void patchLead({ tags: [...lead.tags, tag] }, `Tag "${tag}" adicionada.`);
}

function removeTag(tag: string): void {
  const lead = currentLead();
  if (!lead) return;
  void patchLead({ tags: lead.tags.filter((item) => item !== tag) }, `Tag "${tag}" removida.`);
}

function saveNotes(): void {
  const field = panel?.querySelector('[data-field="notes"]') as HTMLTextAreaElement | null;
  const notes = (field?.value ?? '').trim();
  void patchLead({ profile: { kviqbotNotes: notes } }, 'Memória da IA salva.');
}

function saveStage(value: string): void {
  if (!value) return;
  void patchLead({ stage: value }, 'Estágio atualizado.');
}

function toggleOptOut(): void {
  const lead = currentLead();
  if (!lead) return;
  void patchLead({ optOut: !lead.optOut }, lead.optOut ? 'Opt-out desligado.' : 'Opt-out ligado.');
}

function openModal(kind: Exclude<ModalKind, null>): void {
  state.modal = kind;
  state.error = null;
  state.notice = null;
  if (kind === 'ppv') {
    const methods = state.fan?.methods ?? [];
    state.ppvSource = state.fan?.media?.paid.length ? 'catalog' : 'upload';
    state.ppvMediaId = null;
    state.ppvFiles = [];
    state.ppvPrice = '';
    state.ppvCaption = '';
    state.ppvMethodId = methods[0]?.id ?? '';
    state.ppvCurrency = methods[0]?.currency ?? 'MXN';
  } else {
    const first = state.fan?.ppv?.items[0];
    state.linkTarget = first ? `item:${first.id}` : state.fan?.ppv?.bundles[0] ? `bundle:${state.fan.ppv.bundles[0].id}` : '';
    state.linkNote = '';
  }
  render();
}

function closeModal(): void {
  state.modal = null;
  state.busy = false;
  render();
}

async function submitPpv(): Promise<void> {
  if (!state.peerId) return;
  const priceCents = centsFromPrice(state.ppvPrice);
  if (!priceCents) {
    state.error = 'Informe um preço válido.';
    render();
    return;
  }
  const caption = state.ppvCaption.trim();
  const methodId = state.ppvMethodId || undefined;
  const peerId = state.peerId;
  state.error = null;
  state.notice = null;
  setBusy(true);
  try {
    let label = '';
    if (state.ppvSource === 'upload') {
      if (!state.ppvFiles.length) throw new Error('Escolha as fotos do PPV no seu PC.');
      if (!methodId) throw new Error('Escolha a forma de pagamento.');
      const form = new FormData();
      for (const file of state.ppvFiles) form.append('file', file);
      form.set('priceCents', String(priceCents));
      form.set('currency', state.ppvCurrency);
      form.set('paymentMethodId', methodId);
      if (caption) form.set('caption', caption);
      form.set('title', state.ppvFiles[0]?.name?.replace(/\.[^.]+$/, '') || 'PPV');
      const result = await sendPpvUpload(peerId, form);
      label = result.priceLabel;
    } else {
      if (!state.ppvMediaId) throw new Error('Escolha uma mídia paga do CRM.');
      const result = await sendPpv(peerId, {
        mediaId: state.ppvMediaId,
        priceCents,
        currency: state.ppvCurrency,
        paymentMethodId: methodId,
        ctaText: caption || undefined,
      });
      label = result.priceLabel;
    }
    state.modal = null;
    state.notice = `PPV enviado${label ? ` — ${label}` : ''}.`;
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Falha ao enviar o PPV';
  } finally {
    state.busy = false;
    await refresh();
  }
}

async function submitLink(): Promise<void> {
  if (!state.peerId) return;
  const [type, id] = state.linkTarget.split(':');
  if (!id || (type !== 'item' && type !== 'bundle')) {
    state.error = 'Escolha o conteúdo do link.';
    render();
    return;
  }
  const peerId = state.peerId;
  const note = state.linkNote.trim();
  state.error = null;
  state.notice = null;
  setBusy(true);
  try {
    await sendPaymentLink(peerId, {
      [type === 'item' ? 'itemId' : 'bundleId']: id,
      note: note || undefined,
    });
    state.modal = null;
    state.notice = 'Link de pagamento enviado.';
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Falha ao enviar o link';
  } finally {
    state.busy = false;
    await refresh();
  }
}

export function mountPanel(): void {
  if (panel) return;

  panel = document.createElement('aside');
  panel.className = 'rea-panel';
  panel.innerHTML = `
    <header class="rea-head">
      <img src="${logoUrl}" alt="Nexo" draggable="false">
      <h2>Fan Insights</h2>
      <span class="rea-identity"></span>
      <button type="button" class="rea-icon-btn" data-action="refresh" aria-label="Atualizar">⟳</button>
      <button type="button" class="rea-icon-btn" data-action="close" aria-label="Fechar">✕</button>
    </header>
    <div class="rea-tabs"></div>
    <div class="rea-content"></div>
  `;

  launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'rea-launcher';
  launcher.setAttribute('aria-label', 'Abrir Fan Insights');
  launcher.innerHTML = `<img src="${logoUrl}" alt="Nexo" draggable="false">`;

  document.body.append(panel, launcher);

  content = panel.querySelector('.rea-content');
  tabsHost = panel.querySelector('.rea-tabs');

  // Mídia remota pode falhar (URL assinada expirada, rede): nada de ícone de
  // imagem quebrada. Avatar cai para as iniciais; o resto some no CSS.
  panel.addEventListener('error', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    target.classList.add('is-broken');
    const avatar = target.closest<HTMLElement>('.rea-avatar');
    if (avatar) {
      const fallback = target.dataset.fallback ?? '';
      target.remove();
      avatar.textContent = fallback;
    }
    target.closest<HTMLElement>('.rea-media-item, .rea-preview button')?.classList.add('is-broken');
  }, true);

  launcher.addEventListener('click', () => {
    state.open = true;
    render();
    void refresh();
  });

  panel.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
    if (!target) return;
    const action = target.dataset.action ?? '';
    if (action === 'close') {
      state.open = false;
      render();
    } else if (action === 'refresh') {
      void refresh();
    } else if (action.startsWith('tab:')) {
      state.tab = action.slice(4) as Tab;
      state.notice = null;
      render();
    } else if (action === 'tag:add') {
      addTag();
    } else if (action.startsWith('tag:remove:')) {
      removeTag(action.slice(11));
    } else if (action === 'save:notes') {
      saveNotes();
    } else if (action === 'toggle:optout') {
      toggleOptOut();
    } else if (action === 'toggle:ai') {
      void takeOver(conversation()?.mode === 'ai' ? 'human' : 'ai');
    } else if (action === 'mode:human') {
      void takeOver('human');
    } else if (action === 'mode:ai') {
      void takeOver('ai');
    } else if (action.startsWith('script:')) {
      void runScript(action.slice(7));
    } else if (action === 'open:ppv') {
      openModal('ppv');
    } else if (action === 'open:link') {
      openModal('link');
    } else if (action === 'close:modal') {
      closeModal();
    } else if (action === 'ppv:source:catalog') {
      state.ppvSource = 'catalog';
      render();
    } else if (action === 'ppv:source:upload') {
      state.ppvSource = 'upload';
      render();
    } else if (action.startsWith('ppv:pick:')) {
      state.ppvMediaId = action.slice(9);
      render();
    } else if (action === 'ppv:submit') {
      void submitPpv();
    } else if (action === 'link:submit') {
      void submitLink();
    } else if (action.startsWith('media:send:')) {
      void sendLibraryMedia(action.slice(11));
    }
  });

  panel.addEventListener('input', (event) => {
    const field = (event.target as HTMLElement).getAttribute('data-field');
    if (!field) return;
    const value = inputValue(event.target);
    if (field === 'ppv-price') state.ppvPrice = value;
    else if (field === 'ppv-caption') state.ppvCaption = value;
    else if (field === 'link-note') state.linkNote = value;
  });

  panel.addEventListener('change', (event) => {
    const element = event.target as HTMLElement;
    const field = element.getAttribute('data-field');
    if (!field) return;
    if (field === 'stage') saveStage(inputValue(element));
    else if (field === 'ppv-currency') state.ppvCurrency = inputValue(element);
    else if (field === 'ppv-method') state.ppvMethodId = inputValue(element);
    else if (field === 'link-target') state.linkTarget = inputValue(element);
    else if (field === 'ppv-files') {
      const input = element as HTMLInputElement;
      state.ppvFiles = input.files ? Array.from(input.files) : [];
      render();
    }
  });

  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const field = (event.target as HTMLElement).getAttribute('data-field');
    if (field === 'tag-input') {
      event.preventDefault();
      addTag();
    }
  });

  render();
}

