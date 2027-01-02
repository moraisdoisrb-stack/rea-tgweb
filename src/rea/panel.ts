import appImManager from '@lib/appImManager';
import {
  CRM_URL,
  addContactMemory,
  clearSession,
  deleteContactMemory,
  getSession,
  loadAgentPanel,
  loadFan,
  loadLivePanel,
  markLeadPaid,
  reaMediaUrl,
  saveAgentConfig,
  saveLead,
  sendMessage,
  sendPaymentLink,
  sendPpv,
  sendPpvUpload,
  setMode,
  startReaBroadcast,
  stopReaBroadcast,
  uploadChatMedia,
  type ReaAgentPanel,
  type ReaAgentPatch,
  type ReaFan,
  type ReaLiveBroadcast,
  type ReaLiveChannel,
  type ReaLiveConfig,
  type ReaLivePanel,
  type ReaLiveVideo,
} from './bridge';
import IS_LIVE_STREAM_SUPPORTED from '@environment/liveStreamSupport';
import callsController from '@lib/calls/callsController';
import groupCallsController from '@lib/calls/groupCallsController';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import {NULL_PEER_ID} from '@appManagers/constants';
import {
  getVirtualCameraStatus,
  startVirtualCamera,
  stopVirtualCamera,
  type VirtualCameraConfig,
  type VirtualCameraStatus,
} from './virtualCamera';
import logoUrl from './nexo-fingerprint.svg';
import './panel.scss';

export type ReaPeerInfo = { name: string; username: string | null; photoUrl: string | null };

type Tab = 'info' | 'ppv' | 'automation' | 'sales' | 'agent' | 'media' | 'live';
type ModalKind = 'link' | null;

type AgentDraft = {
  id: string;
  systemPrompt: string;
  model: string;
  activationKeyword: string;
  handoffKeywords: string;
  temperature: string;
  maxOutputTokens: string;
  startAiOnNewConversation: boolean;
  enabled: boolean;
  aiReplyDelaySeconds: string;
};

type PanelState = {
  open: boolean;
  tab: Tab;
  peerId: string | null;
  /** null = ainda não identificado; false = grupo/canal (sem lead no CRM). */
  peerIsUser: boolean | null;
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
  ppvTitle: string;
  ppvTag: string;
  ppvPrice: string;
  ppvCurrency: string;
  ppvPaymentData: string;
  ppvPaymentInstructions: string;
  ppvCaption: string;
  ppvButtonOn: boolean;
  ppvButtonText: string;
  mediaFile: File | null;
  mediaCaption: string;
  linkTarget: string;
  linkNote: string;
  agentPanel: ReaAgentPanel | null;
  agentDraft: AgentDraft | null;
  agentLoading: boolean;
  live: ReaLivePanel | null;
  liveLoading: boolean;
  liveBusy: boolean;
  liveConfigId: string;
  liveChatId: string;
  /** Vídeo escolhido para ir ao ar (vazio = o vídeo da configuração). */
  liveMediaId: string;
  liveNotice: string | null;
  liveError: string | null;
  /** Configuração salva usada como câmera na chamada DM (vazio = câmera real). */
  callVirtualConfigId: string;
  callBusy: boolean;
  callVirtualName: string | null;
  /** "Sem vídeo": videochat com temporizador + tela de chat; termina ao fim da espera. */
  semVideo: { configName: string; startedAt: number; endAt: number } | null;
};

const state: PanelState = {
  open: false,
  tab: 'info',
  peerId: null,
  peerIsUser: null,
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
  ppvTitle: '',
  ppvTag: '',
  ppvPrice: '',
  ppvCurrency: 'MXN',
  ppvPaymentData: '',
  ppvPaymentInstructions: '',
  ppvCaption: '',
  ppvButtonOn: true,
  ppvButtonText: '',
  mediaFile: null,
  mediaCaption: '',
  linkTarget: '',
  linkNote: '',
  agentPanel: null,
  agentDraft: null,
  agentLoading: false,
  live: null,
  liveLoading: false,
  liveBusy: false,
  liveConfigId: '',
  liveChatId: '',
  liveMediaId: '',
  liveNotice: null,
  liveError: null,
  callVirtualConfigId: '',
  callBusy: false,
  callVirtualName: null,
  semVideo: null,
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
/** Conta Telegram desta aba, para diferenciar abas de contas diferentes. */
let accountLabel = '';

function paintIdentity(): void {
  const identity = panel?.querySelector('.rea-identity');
  if (!identity) return;
  const session = getSession();
  identity.textContent = [session ? session.workspace.name : 'sem sessão Nexo', accountLabel]
    .filter(Boolean)
    .join(' · ');
}

export function setAccountLabel(label: string): void {
  if (accountLabel === label) return;
  accountLabel = label;
  paintIdentity();
}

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
  ['live', 'Live'],
  ['ppv', 'Criar PPV'],
  ['sales', 'Vendas'],
  ['agent', 'Agente IA'],
  ['automation', 'Automação'],
  ['media', 'Mídia'],
];

function renderTabs(): void {
  if (!tabsHost) return;
  // Grupo/canal não tem lead: o quadro mostra só a aba de chamada/transmissão.
  if (state.peerIsUser === false) {
    tabsHost.innerHTML = '<button type="button" class="rea-tab is-active" data-action="tab:live">Live e chamada</button>';
    return;
  }
  tabsHost.innerHTML = TABS.map(
    ([key, label]) =>
      `<button type="button" class="rea-tab${state.tab === key ? ' is-active' : ''}" data-action="tab:${key}">${label}</button>`,
  ).join('');
  // Com muitas abas, a ativa pode ficar fora da faixa visível ao reabrir o quadro.
  const host = tabsHost;
  requestAnimationFrame(() => {
    host.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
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

function renderQuickLive(): string {
  return `
    <div class="rea-section">
      <h3 class="rea-section-title">Live e chamada</h3>
      <button type="button" class="rea-btn is-block" data-action="live:call" ${state.peerId ? '' : 'disabled'} style="margin-bottom:8px">
        Iniciar chamada de vídeo
      </button>
      <button type="button" class="rea-btn is-primary is-block" data-action="tab:live">Transmissão ao vivo</button>
      <p class="rea-empty">A transmissão usa uma configuração de vídeo salva e um canal do CRM.</p>
    </div>`;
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
    </div>
    ${renderQuickLive()}`;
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
      <button type="button" class="rea-btn is-primary is-block" data-action="tab:ppv" ${canSendPaid ? '' : 'disabled'}>+ Criar PPV agora</button>
      <button type="button" class="rea-btn is-block" style="margin-top:8px" data-action="ppv:paid" ${canSendPaid && conversation()?.paymentStatus !== 'paid' ? '' : 'disabled'}>
        ${conversation()?.paymentStatus === 'paid' ? 'Lead já pagou ✓' : 'Lead pagou — liberar mídia'}
      </button>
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
  const uploadBlock = `
    <div class="rea-section">
      <h3 class="rea-section-title">Enviar do PC</h3>
      <input class="rea-file" type="file" data-field="media-file">
      <p class="rea-empty">${
        state.mediaFile ? `Selecionado: ${esc(state.mediaFile.name)}` : 'Foto, vídeo ou documento.'
      }</p>
      <div class="rea-field">
        <label for="rea-media-caption">Legenda (opcional)</label>
        <input id="rea-media-caption" type="text" maxlength="400" data-field="media-caption" value="${esc(state.mediaCaption)}">
      </div>
      <button type="button" class="rea-btn is-primary is-block" data-action="media:upload" ${state.busy || !state.mediaFile ? 'disabled' : ''}>
        ${state.busy ? 'Enviando…' : 'Enviar arquivo'}
      </button>
    </div>`;
  if (!library.length) {
    return `${uploadBlock}<p class="rea-empty">Nenhuma mídia recente na biblioteca do CRM.</p>`;
  }
  return `
    ${uploadBlock}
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

function formatWait(seconds: number): string {
  if (!seconds) return 'sem espera';
  if (seconds < 60) return `${seconds}s de espera`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes}min ${rest}s de espera` : `${minutes}min de espera`;
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

type LivePlayback = {
  waiting: boolean;
  timerSeconds: number;
  duration: number | null;
  percent: number;
  phase: string | null;
};

function phaseFor(percent: number): string {
  if (percent < 15) return 'Início';
  if (percent >= 80) return 'Fim';
  return 'Meio';
}

/** Posição do vídeo a partir do tempo de saída do ffmpeg (que inclui a espera). */
function playbackFromOutput(
  outputSeconds: number,
  waitingSeconds: number,
  durationSeconds: number | null,
  loopEnabled: boolean,
): LivePlayback {
  const waitingTotal = Math.max(0, waitingSeconds);
  const remaining = waitingTotal - outputSeconds;
  if (remaining > 0.5) {
    return {
      waiting: true,
      timerSeconds: Math.ceil(remaining),
      duration: null,
      percent: waitingTotal ? Math.min(100, (outputSeconds / waitingTotal) * 100) : 0,
      phase: null,
    };
  }
  let position = Math.max(0, outputSeconds - waitingTotal);
  const duration = durationSeconds && durationSeconds > 1 ? durationSeconds : null;
  if (duration) position = loopEnabled ? position % duration : Math.min(position, duration);
  const percent = duration ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
  return {
    waiting: false,
    timerSeconds: position,
    duration,
    percent,
    phase: duration ? phaseFor(percent) : null,
  };
}

function activePlayback(b: ReaLiveBroadcast, nowMs: number, polledAtMs: number): LivePlayback {
  const startedMs = Date.parse(b.startedAt);
  const sinceStart = Number.isFinite(startedMs) ? (nowMs - startedMs) / 1000 : 0;
  const output =
    b.positionSeconds != null
      ? b.positionSeconds + Math.max(0, (nowMs - polledAtMs) / 1000)
      : sinceStart;
  return playbackFromOutput(
    output,
    b.waitingSeconds,
    b.mediaDurationSeconds,
    b.loopEnabled,
  );
}

function virtualPlayback(s: VirtualCameraStatus): LivePlayback {
  if (s.waiting) {
    const total = Math.max(0, s.waitingSeconds);
    const remaining = Math.max(0, s.waitingRemainingSeconds);
    return {
      waiting: true,
      timerSeconds: remaining,
      duration: null,
      percent: total ? Math.min(100, ((total - remaining) / total) * 100) : 0,
      phase: null,
    };
  }
  const duration = s.durationSeconds > 1 ? s.durationSeconds : null;
  let position = Math.max(0, s.positionSeconds);
  if (duration && s.loopEnabled) position %= duration;
  const percent = duration ? Math.min(100, (position / duration) * 100) : 0;
  return {
    waiting: false,
    timerSeconds: position,
    duration,
    percent,
    phase: duration ? phaseFor(percent) : null,
  };
}

function progressHtml(playback: LivePlayback, attrs = ''): string {
  const head = playback.waiting
    ? `<span>Tela de espera</span><span>faltam <strong>${formatClock(playback.timerSeconds)}</strong></span>`
    : `<span>Vídeo</span><span><strong>${formatClock(playback.timerSeconds)}</strong>${
        playback.duration ? ` de ${formatClock(playback.duration)}` : ''
      }${playback.phase ? ` · ${playback.phase}` : ''}</span>`;
  return `
    <div class="rea-progress${playback.waiting ? ' is-waiting' : ''}"${attrs}>
      <div class="rea-progress-head">${head}</div>
      <div class="rea-progress-track"><div class="rea-progress-fill" style="width:${playback.percent.toFixed(1)}%"></div></div>
    </div>`;
}

/** Último quadro da live ativa, para o cronômetro/barra andarem a cada segundo. */
let liveProgressSnapshot: { broadcast: ReaLiveBroadcast; at: number } | null = null;

function crmLinks(): string {
  return `
    <div class="rea-actions" style="margin-top:10px">
      <a class="rea-btn" href="${CRM_URL}/dashboard/broadcast" target="_blank" rel="noreferrer" style="flex:1">Transmissão no CRM</a>
      <a class="rea-btn" href="${CRM_URL}/dashboard/inboxes" target="_blank" rel="noreferrer" style="flex:1">Conta Telegram</a>
    </div>`;
}

function renderCallSection(): string {
  const name = state.info?.name ?? 'o contato';
  const configs = state.live?.configs ?? [];
  const selected = configs.find((item) => item.id === state.callVirtualConfigId) ?? null;
  const options = [
    '<option value="">Câmera do navegador</option>',
    ...configs.map(
      (item) =>
        `<option value="${esc(item.id)}"${item.id === state.callVirtualConfigId ? ' selected' : ''}>${esc(item.name)}</option>`,
    ),
  ].join('');
  const summary = selected
    ? `<div class="rea-chips" style="margin-top:10px">
        ${chip(selected.name)}
        ${selected.waitingSeconds > 0 ? chip(formatWait(selected.waitingSeconds)) : ''}
        ${selected.blurEnabled && selected.waitingSeconds > 0 ? chip(`blur ${selected.blurIntensity}`) : ''}
        ${selected.loopEnabled ? chip('loop') : chip('sem loop')}
        ${selected.autoStopEnabled ? chip(`Auto Stop ${Math.round(selected.maxDurationSec / 60)} min`) : ''}
      </div>`
    : '';
  const active = virtualStatusCard();
  return `
    <div class="rea-section">
      <h3 class="rea-section-title">Chamada de vídeo 1x1 (DM)</h3>
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>${esc(name)}</strong>
          <span>Chamada privada pelo Telegram Web, com câmera e microfone deste navegador.</span>
        </div>
        <span class="rea-badge${state.peerId ? ' is-green' : ''}">${state.peerId ? 'DM aberto' : 'sem DM'}</span>
      </div>
      <label for="rea-call-camera" style="display:block;margin-top:10px" class="rea-empty">Câmera na chamada</label>
      <select id="rea-call-camera" data-field="call-virtual" ${state.callBusy ? 'disabled' : ''}>${options}</select>
      ${active}
      <button type="button" class="rea-btn is-primary is-block" style="margin-top:10px" data-action="live:call" ${
        state.peerId && !state.callBusy ? '' : 'disabled'
      }>
        ${
          state.callBusy
            ? 'Preparando…'
            : selected
              ? 'Iniciar chamada com vídeo salvo'
              : 'Iniciar chamada de vídeo'
        }
      </button>
      <p class="rea-empty">${
        selected
          ? 'O vídeo salvo aparece no lugar da câmera e o áudio do vídeo vai junto; o microfone continua sendo o seu.'
          : configs.length
            ? 'A chamada usa a câmera ao vivo.'
            : 'Nenhum vídeo salvo carregado. Abra a aba Live com sessão do CRM para escolher um.'
      }</p>
    </div>`;
}

/** Canal aberto no Telegram localizado na lista de canais do CRM. */
function currentChannelRow(): ReaLiveChannel | null {
  const data = state.live;
  if (!data) return null;
  const username = state.info?.username?.replace(/^@/, '').toLowerCase() || null;
  const digits = (value: string | null) => (value ? value.replace(/^-100/, '').replace(/\D/g, '') : '');
  const peerDigits = digits(state.peerId);
  return (
    data.channels.find(
      (item) =>
        (username && item.username && item.username.toLowerCase() === username) ||
        (peerDigits && item.chatId && digits(item.chatId) === peerDigits),
    ) ?? null
  );
}

/** Vídeo salvo escolhido, comum aos Módulos 1 (live) e 2 (videochat). */
function selectedLiveVideo(): {
  data: ReaLivePanel | null;
  videos: ReaLiveVideo[];
  configs: ReaLiveConfig[];
  config: ReaLiveConfig | null;
  video: ReaLiveVideo | null;
} {
  const data = state.live;
  const videos = data?.videos ?? [];
  const configs = data?.configs ?? [];
  const config = configs.find((item) => item.id === state.liveConfigId) ?? configs[0] ?? null;
  // Configuração "Sem vídeo": não há mídia; só temporizador + tela de chat.
  const semVideo = Boolean(
    config && !config.mediaId && config.chatWaitingEnabled && config.waitingSeconds > 0,
  );
  const mediaId = semVideo
    ? ''
    : state.liveMediaId || config?.mediaId || videos[0]?.id || '';
  const video = semVideo ? null : (videos.find((item) => item.id === mediaId) ?? videos[0] ?? null);
  return { data, videos, configs, config, video };
}

function chip(text: string): string {
  return `<span class="rea-chip">${esc(text)}</span>`;
}

/** Chamada ativa: DM 1x1 ou videochat de grupo, qualquer que seja o caminho. */
function activeCallExists(): boolean {
  if (callsController.currentCall) return true;
  const group = groupCallsController.groupCall;
  return Boolean(group && group.state !== GROUP_CALL_STATE.CLOSED);
}

async function hangUpActiveCall(): Promise<void> {
  const dm = callsController.currentCall;
  if (dm) {
    await dm.hangUp('phoneCallDiscardReasonHangup').catch(() => {});
    return;
  }
  const group = groupCallsController.groupCall;
  // `discard = true` fecha a chamada de grupo por completo (e não só sai dela):
  // derruba o videochat para todos e faz o Telegram postar sozinho a notificação
  // nativa de "vídeo chat / transmissão terminada" no chat.
  if (group) await group.hangUp(true).catch(() => {});
}

/**
 * Vídeo terminou (ou tempo máximo): encerra a chamada, como no Módulo 1. O
 * próprio Telegram dispara a notificação nativa "transmissão/vídeo chat
 * terminada" no chat quando a chamada fecha; não enviamos texto nenhum.
 */
function endVideoCall(reason: 'video-end' | 'max-duration'): void {
  const label =
    reason === 'max-duration'
      ? 'Tempo máximo da configuração atingido'
      : 'Vídeo finalizado com o loop desligado';
  void hangUpActiveCall().finally(() => {
    stopVirtualCamera();
    state.callVirtualName = null;
    virtualCallSeen = false;
    const message = `${label}: chamada encerrada.`;
    if (state.peerIsUser === false) state.liveNotice = message;
    else state.notice = message;
    render();
  });
}

function virtualOptionsFor(
  config: ReaLiveConfig | null,
  videoTitle: string,
  configName: string,
  fillWaiting = false,
): {
  config: VirtualCameraConfig;
  videoTitle: string;
  configName: string;
  fillWaiting?: boolean;
  onWaitingEnded: () => void;
  onEnded: (reason: 'video-end' | 'max-duration') => void;
} {
  return {
    config: config
      ? {
          waitingSeconds: config.waitingSeconds,
          waitingMessage: config.waitingMessage,
          chatWaitingEnabled: config.chatWaitingEnabled,
          blurEnabled: config.blurEnabled,
          blurIntensity: config.blurIntensity,
          loopEnabled: config.loopEnabled,
          autoStopEnabled: config.autoStopEnabled,
          maxDurationSec: config.maxDurationSec,
        }
      : {},
    videoTitle,
    configName,
    ...(fillWaiting ? { fillWaiting: true } : {}),
    // Tela de espera com chat: o sender/SFU source já existem (joinVideo:true),
    // então basta reativar o participant.video sem renegociar o SFU. A conta
    // entra mutada (join muted) e se desmuta sozinha aqui, quando o vídeo entra,
    // para o som do vídeo sair através da conta desmutada conectada a ele.
    onWaitingEnded: () => {
      const group = groupCallsController.groupCall;
      if (group) {
        void group
          .editParticipant(group.participant, { videoStopped: false, videoPaused: false })
          .catch(() => {});
        void group.changeUserMuted(NULL_PEER_ID, false).catch(() => {});
      }
    },
    onEnded: endVideoCall,
  };
}

function virtualStatusCardInner(): string {
  const s: VirtualCameraStatus | null = getVirtualCameraStatus();
  if (!state.callVirtualName || !s) return '';
  const label = s.ended ? 'Vídeo finalizado' : s.waiting ? 'Em espera' : 'No ar';
  const metrics = [
    s.videoTitle ? chip(s.videoTitle) : '',
    s.configName ? chip(s.configName) : '',
    s.waitingSeconds > 0 ? chip(formatWait(s.waitingSeconds)) : '',
    s.blurEnabled ? chip(`blur ${s.blurIntensity}`) : '',
    s.loopEnabled ? chip('loop') : chip('sem loop'),
    s.autoStopEnabled ? chip(`Auto Stop ${Math.round(s.maxDurationSec / 60)} min`) : '',
    chip(`ligada há ${formatClock(s.elapsedSeconds)}`),
  ]
    .filter(Boolean)
    .join('');
  return `
    <div class="rea-toggle-row">
      <div class="rea-toggle-text">
        <strong>Câmera virtual: ${esc(s.videoTitle ?? state.callVirtualName)}</strong>
        <span>${esc(
          s.waiting && s.waitingMessage
            ? s.waitingMessage
            : 'Espera, blur, loop e encerramento seguem a configuração do CRM.',
        )}</span>
      </div>
      <span class="rea-badge${s.ended || s.waiting ? '' : ' is-red'}">${label}</span>
    </div>
    <div class="rea-chips" style="margin-top:10px">${metrics}</div>
    ${progressHtml(virtualPlayback(s))}
    <div class="rea-actions" style="margin-top:10px">
      <button type="button" class="rea-btn" style="flex:1" data-action="virtual:stop">Voltar à câmera real</button>
      <button type="button" class="rea-btn" style="flex:1" data-action="virtual:endcall">Encerrar chamada</button>
    </div>`;
}

function virtualStatusCard(): string {
  const inner = virtualStatusCardInner();
  return inner ? `<div class="rea-virtual-card">${inner}</div>` : '';
}

/** Card do "Sem vídeo": videochat com temporizador + tela de chat; termina no fim da espera. */
function semVideoStatusCard(): string {
  const sv = state.semVideo;
  if (!sv) return '';
  const total = Math.max(1, Math.ceil((sv.endAt - sv.startedAt) / 1000));
  const remain = Math.max(0, Math.ceil((sv.endAt - Date.now()) / 1000));
  const percent = Math.min(100, ((total - remain) / total) * 100);
  const metrics = [sv.configName ? chip(sv.configName) : '', chip(`faltam ${formatWait(remain)}`)].join('');
  return `
    <div class="rea-virtual-card rea-semvideo-card">
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>Sem vídeo · ${esc(sv.configName)}</strong>
          <span>Videochat sem faixa de vídeo; a chamada termina quando a espera acaba.</span>
        </div>
        <span class="rea-badge">${remain > 0 ? 'Em espera' : 'Encerrando…'}</span>
      </div>
      <div class="rea-chips" style="margin-top:10px">${metrics}</div>
      ${progressHtml(
        { waiting: true, timerSeconds: remain, duration: null, percent, phase: null },
        ' style="margin-top:10px"',
      )}
      <div class="rea-actions" style="margin-top:10px">
        <button type="button" class="rea-btn" style="flex:1" data-action="virtual:endcall">Encerrar chamada</button>
      </div>
    </div>`;
}

function endActiveCallFromPanel(): void {
  void hangUpActiveCall().finally(() => {
    stopVirtualCamera();
    state.callVirtualName = null;
    state.semVideo = null;
    virtualCallSeen = false;
    if (state.peerIsUser === false) state.liveNotice = 'Chamada encerrada.';
    else state.notice = 'Chamada encerrada.';
    render();
  });
}

/** A câmera só é desligada depois de ver a chamada conectar (evita setup). */
let virtualCallSeen = false;

/**
 * Grupo/canal: Módulo 1 (live com vídeo gravado pelo motor do CRM) e Módulo 2
 * (videochat em tempo real do Telegram, com o mesmo vídeo como câmera).
 */
function renderTelegramChatSection(): string {
  const isChannel = Boolean(appImManager.chat?.isChannel);
  const name = state.info?.name ?? (isChannel ? 'este canal' : 'este grupo');
  const { data, videos, configs, config, video } = selectedLiveVideo();
  const hasSession = Boolean(getSession());
  const effectiveMediaId = video?.id ?? '';
  const videoOptions = videos
    .map(
      (item) =>
        `<option value="${esc(item.id)}"${item.id === effectiveMediaId ? ' selected' : ''}>${esc(item.title)}</option>`,
    )
    .join('');
  const configOptions = configs
    .map(
      (item) =>
        `<option value="${esc(item.id)}"${config?.id === item.id ? ' selected' : ''}>${esc(item.name)}</option>`,
    )
    .join('');
  const configSummary = config
    ? `<div class="rea-chips" style="margin-top:8px">
        ${chip(config.name)}
        ${config.waitingSeconds > 0 ? chip(formatWait(config.waitingSeconds)) : ''}
        ${config.blurEnabled && config.waitingSeconds > 0 ? chip(`blur ${config.blurIntensity}`) : ''}
        ${config.loopEnabled ? chip('loop') : chip('sem loop')}
        ${config.autoStopEnabled ? chip(`Auto Stop ${Math.round(config.maxDurationSec / 60)} min`) : ''}
      </div>`
    : '';
  const target = isChannel ? currentChannelRow() : null;

  const mediaField =
    data && videos.length
      ? `<div class="rea-field">
          <label for="rea-current-live-media">Vídeo salvo (Módulos 1 e 2)</label>
          <select id="rea-current-live-media" data-field="live-media" ${state.liveBusy ? 'disabled' : ''}>${videoOptions}</select>
        </div>`
      : '';
  const status = !hasSession
    ? '<p class="rea-error">Abra esta página pelo botão Telegram no Nexo para usar os vídeos salvos.</p>'
    : !data && state.liveLoading
      ? '<p class="rea-empty">Carregando vídeos e canais do CRM…</p>'
      : !data
        ? '<p class="rea-error">Não foi possível carregar os vídeos e canais do CRM.</p>'
        : !videos.length
          ? '<p class="rea-error">Nenhum vídeo na biblioteca do CRM. Envie o vídeo em Mídia → Vídeo no Nexo.</p>'
          : '';
  const semVideoConfig = Boolean(
    config && !config.mediaId && config.chatWaitingEnabled && config.waitingSeconds > 0,
  );
  const module2Ready = Boolean(hasSession && data && (video || semVideoConfig));
  const module2Caption = semVideoConfig
    ? isChannel
      ? `Entra no videochat do canal sem publicar vídeo: só o temporizador e a tela de chat; quando a espera acaba, a chamada termina.`
      : `Entra no videochat de ${esc(name)} sem publicar vídeo: só o temporizador e a tela de chat; quando a espera acaba, a chamada termina.`
    : isChannel
      ? `Entra no videochat do canal com o vídeo escolhido no lugar da sua câmera e o áudio do vídeo na chamada; participantes, mute e saída ficam no painel nativo do Telegram.`
      : `Entra no videochat de ${esc(name)} com o vídeo escolhido no lugar da sua câmera e o áudio do vídeo na chamada; participantes, mute e saída ficam no painel nativo do Telegram.`;

  const module2Active = Boolean(getVirtualCameraStatus() || state.semVideo);
  const module2 = `
    <button type="button" class="rea-btn is-primary is-block" data-action="native:videochat" ${module2Ready && !state.liveBusy && !module2Active ? '' : 'disabled'}>
      ${state.liveBusy ? 'Preparando…' : module2Active ? 'Videochat em andamento' : semVideoConfig ? 'Sem vídeo · Abrir videochat com temporizador' : 'Módulo 2 · Abrir videochat com vídeo gravado'}
    </button>
    <p class="rea-empty">${module2Caption}</p>
    <div data-live-module2>${virtualStatusCard()}${semVideoStatusCard()}</div>`;

  const targetLabel = isChannel ? 'canal' : 'grupo';
  const module1Extra = !data
    ? ''
    : !config
      ? '<p class="rea-error">Nenhuma configuração de transmissão no CRM. Crie uma em Transmissão ao Vivo no Nexo.</p>'
      : !target
        ? `<p class="rea-error">Este ${targetLabel} ainda não está sincronizado no CRM. Conecte-o em Inboxes → Canais no Nexo.</p>`
        : '';
  const module1Ready = Boolean(hasSession && data && config && video && target);

  return `
    <div class="rea-section">
      <h3 class="rea-section-title">Transmissão do Telegram no ${targetLabel}</h3>
      ${mediaField}
      ${status}
      <h4 class="rea-section-title" style="margin-top:16px">Módulo 1 · Live com vídeo gravado</h4>
      ${
        data && config
          ? `<div class="rea-field">
              <label for="rea-current-live-config">Ajustes da transmissão (espera, loop, blur)</label>
              <select id="rea-current-live-config" data-field="live-config" ${state.liveBusy ? 'disabled' : ''}>${configOptions}</select>
            </div>
            ${configSummary}`
          : ''
      }
      ${module1Extra}
      <button type="button" class="rea-btn is-primary is-block" data-action="live:start-current" ${module1Ready && !state.liveBusy ? '' : 'disabled'}>
        ${state.liveBusy ? 'Preparando…' : 'Módulo 1 · Iniciar transmissão com vídeo gravado'}
      </button>
      <p class="rea-empty">${
        isChannel
          ? 'Abre a live do canal pelo motor do CRM já transmitindo o vídeo escolhido.'
          : 'Abre a call do grupo pelo motor do CRM com o vídeo escolhido. O Telegram mostra como video chat, sem tag LIVE.'
      }</p>
      <h4 class="rea-section-title" style="margin-top:16px">Módulo 2 · Videochat em tempo real</h4>
      ${module2}
      <h4 class="rea-section-title" style="margin-top:16px">Avançado</h4>
      <button type="button" class="rea-btn is-block" data-action="native:rtmp" ${state.liveBusy ? 'disabled' : ''}>
        Live nativa por OBS/RTMP
      </button>
      <p class="rea-empty">${esc(name)} · a opção nativa entrega URL e chave para o OBS; não usa o vídeo da biblioteca.</p>
    </div>`;
}

function liveActionsHeader(): string {
  return state.peerIsUser === false ? renderTelegramChatSection() : renderCallSection();
}

function renderLiveTab(): string {
  if (state.liveLoading && !state.live) {
    return `${liveActionsHeader()}<p class="rea-empty">Carregando transmissões…</p>`;
  }
  const data = state.live;
  const notice = state.liveNotice
    ? `<p class="rea-chip rea-ok" style="margin-bottom:10px">${esc(state.liveNotice)}</p>`
    : '';
  const error = state.liveError
    ? `<p class="rea-error" style="margin-bottom:10px">${esc(state.liveError)}</p>`
    : '';
  if (!data) {
    return `
      ${liveActionsHeader()}
      <div class="rea-section">
        <h3 class="rea-section-title">Transmissão ao vivo</h3>
        ${error}
        <p class="rea-empty">Não foi possível carregar as transmissões.</p>
        <button type="button" class="rea-btn" data-action="live:reload">Tentar de novo</button>
        ${crmLinks()}
      </div>`;
  }

  const account = data.account;
  const accountReady = Boolean(account?.connected && account.hasSession);
  const motorReady = data.worker.ok && data.worker.configured;
  const selectedConfig = data.configs.find((item) => item.id === state.liveConfigId) ?? data.configs[0] ?? null;
  const selectedChat = data.channels.find((item) => item.id === state.liveChatId) ?? data.channels[0] ?? null;
  const active = data.broadcasts.find(
    (item) => item.status === 'starting' || item.status === 'live' || item.status === 'stopping',
  );
  const recent = data.broadcasts.find(
    (item) =>
      (item.status === 'ended' || item.status === 'failed') &&
      item.endedAt &&
      Date.now() - Date.parse(item.endedAt) < 10 * 60_000,
  );
  liveProgressSnapshot = active ? { broadcast: active, at: Date.now() } : null;

  const accountBadge = accountReady
    ? `<span class="rea-badge is-green">${esc(account!.label)} conectada ao motor</span>`
    : '<span class="rea-badge">conta sem sessão no motor</span>';
  const motorBadge = motorReady
    ? '<span class="rea-badge is-green">Motor pronto</span>'
    : '<span class="rea-badge">motor indisponível</span>';

  const warnings: string[] = [];
  if (data.accountWarning) warnings.push(`<p class="rea-error">${esc(data.accountWarning)}</p>`);
  if (!data.account && !data.accountWarning) {
    warnings.push(
      '<p class="rea-error">Conta Telegram desta aba ainda não identificada. Recarregue a página do Telegram Web.</p>',
    );
  }
  if (data.worker.ok && !data.worker.configured) {
    warnings.push(
      '<p class="rea-error">O worker está sem TELEGRAM_API_ID / TELEGRAM_API_HASH. Configure o motor para transmitir.</p>',
    );
  }
  if (!data.worker.ok) {
    warnings.push(
      `<p class="rea-error">Motor Telegram indisponível${data.worker.error ? `: ${esc(data.worker.error)}` : ''}.</p>`,
    );
  }

  let body = '';
  if (active) {
    const channel = data.channels.find((item) => item.id === active.chatRowId);
    const config = data.configs.find((item) => item.id === active.configId);
    const label =
      active.status === 'live' ? 'No ar' : active.status === 'starting' ? 'Iniciando' : 'Encerrando';
    const metrics: string[] = [];
    const sendRate = [
      active.fps != null ? `${Math.round(active.fps)} fps` : null,
      active.bitrateKbps != null ? `${active.bitrateKbps} kbps` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    if (sendRate) metrics.push(sendRate);
    if (active.mediaWidth != null && active.mediaHeight != null) {
      metrics.push(`${active.mediaWidth}×${active.mediaHeight}`);
    }
    if (active.restarts > 0) {
      metrics.push(`${active.restarts} reconexão${active.restarts > 1 ? 'ões' : ''}`);
    }
    body = `
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>${esc(active.title)}</strong>
          <span>${esc(channel?.title ?? active.chatRowId)}</span>
        </div>
        <span class="rea-badge is-red">${label}</span>
      </div>
      <div class="rea-chips" style="margin-top:10px">
        ${config ? `<span class="rea-chip">${esc(config.name)}</span>` : ''}
        ${active.waitingSeconds > 0 ? `<span class="rea-chip">${esc(formatWait(active.waitingSeconds))}</span>` : ''}
        ${active.loopEnabled ? '<span class="rea-chip">loop</span>' : ''}
        ${active.autoStopEnabled ? `<span class="rea-chip">Auto Stop ${Math.round(active.maxDurationSec / 60)} min</span>` : ''}
        ${metrics.map((item) => `<span class="rea-chip">${esc(item)}</span>`).join('')}
        <span class="rea-chip">desde ${esc(when(active.startedAt))}</span>
      </div>
      ${progressHtml(
        activePlayback(active, Date.now(), liveProgressSnapshot?.at ?? Date.now()),
        ' data-live-progress',
      )}
      ${active.warning ? `<p class="rea-empty">${esc(active.warning)}</p>` : ''}
      ${active.error ? `<p class="rea-error">${esc(active.error)}</p>` : ''}
      <button type="button" class="rea-btn is-block" style="margin-top:10px" data-action="live:stop:${esc(active.id)}" ${state.liveBusy ? 'disabled' : ''}>
        ${state.liveBusy ? 'Encerrando…' : 'Encerrar transmissão'}
      </button>`;
  } else if (data.configs.length === 0) {
    body = '<p class="rea-empty">Nenhuma configuração de vídeo ativa com vídeo. Crie ou ative uma em Transmissão ao Vivo no CRM.</p>';
  } else if (data.channels.length === 0) {
    body = '<p class="rea-empty">Nenhum canal ou grupo conectado e ativo. Conecte em Inboxes → Canais no CRM.</p>';
  } else {
    const videos = data.videos ?? [];
    const effectiveMediaId = state.liveMediaId || selectedConfig?.mediaId || '';
    const selectedVideo = videos.find((item) => item.id === effectiveMediaId) ?? null;
    const videoOptions = videos
      .map(
        (item) =>
          `<option value="${esc(item.id)}"${item.id === effectiveMediaId ? ' selected' : ''}>${esc(item.title)}</option>`,
      )
      .join('');
    const configOptions = data.configs
      .map(
        (item) =>
          `<option value="${esc(item.id)}"${selectedConfig?.id === item.id ? ' selected' : ''}>${esc(item.name)}</option>`,
      )
      .join('');
    const channelOptions = data.channels
      .map(
        (item) =>
          `<option value="${esc(item.id)}"${selectedChat?.id === item.id ? ' selected' : ''}>${item.kind === 'group' ? 'Grupo · ' : 'Canal · '}${esc(item.title)}${item.username ? ` (@${esc(item.username)})` : ''}</option>`,
      )
      .join('');
    const groupHint =
      selectedChat?.kind === 'group'
        ? '<p class="rea-empty">Grupo selecionado: a transmissão funciona, mas o Telegram mostra como video chat, sem tag LIVE nem contador de espectadores.</p>'
        : '';
    const summary = selectedConfig
      ? `<p class="rea-empty">${esc(selectedVideo?.title ?? selectedConfig.mediaTitle)} · ${esc(formatWait(selectedConfig.waitingSeconds))}${
          selectedConfig.blurEnabled ? ' · blur' : ''
        }${selectedConfig.loopEnabled ? ' · loop' : ''}${
          selectedConfig.autoStopEnabled
            ? ` · Auto Stop ${Math.round(selectedConfig.maxDurationSec / 60)} min`
            : ''
        }</p>`
      : '';
    body = `
      <div class="rea-field">
        <label for="rea-live-media">Vídeo da transmissão</label>
        <select id="rea-live-media" data-field="live-media">${videoOptions}</select>
      </div>
      <div class="rea-field">
        <label for="rea-live-config">Ajustes (espera, loop, blur)</label>
        <select id="rea-live-config" data-field="live-config">${configOptions}</select>
      </div>
      <div class="rea-field">
        <label for="rea-live-chat">Canal ou grupo de destino</label>
        <select id="rea-live-chat" data-field="live-chat">${channelOptions}</select>
      </div>
      ${groupHint}
      ${summary}
      <button type="button" class="rea-btn is-primary is-block" style="margin-top:10px" data-action="live:start" ${
        state.liveBusy || !accountReady || !motorReady || !selectedConfig || !selectedVideo || !selectedChat ? 'disabled' : ''
      }>
        ${state.liveBusy ? 'Iniciando…' : 'Módulo 1 · Iniciar transmissão'}
      </button>`;
  }

  const recentLine = recent
    ? `<p class="rea-empty">Última live ${recent.status === 'failed' ? 'falhou' : 'encerrou'}${recent.error ? `: ${esc(recent.error)}` : '.'}</p>`
    : '';

  return `
    ${liveActionsHeader()}
    <div class="rea-section">
      <h3 class="rea-section-title">Transmissão ao vivo</h3>
      ${notice}
      ${error}
      <div class="rea-chips">${accountBadge}${motorBadge}</div>
      ${warnings.join('')}
      ${body}
      ${recentLine}
      ${crmLinks()}
    </div>`;
}

function renderPpvTab(): string {
  const canSendPaid = state.fan?.permissions?.canSendPaid ?? false;
  if (!canSendPaid) {
    return '<p class="rea-empty">Seu perfil não tem permissão para enviar conteúdo pago.</p>';
  }
  const paid = state.fan?.media?.paid ?? [];
  const paymentStatus = conversation()?.paymentStatus ?? null;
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
  const paymentBlock = state.ppvButtonOn
    ? `
      <div class="rea-field">
        <label for="rea-ppv-payment-data">Dados de pagamento do botão</label>
        <textarea id="rea-ppv-payment-data" data-field="ppv-payment-data" placeholder="Pix, Nequi, Zelle, link…">${esc(state.ppvPaymentData)}</textarea>
        <p class="rea-empty">Sai quando o lead toca em “Já paguei”. Não depende de gateway.</p>
      </div>
      <div class="rea-field">
        <label for="rea-ppv-payment-instructions">Instruções extras (opcional)</label>
        <input id="rea-ppv-payment-instructions" type="text" maxlength="500" data-field="ppv-payment-instructions" value="${esc(state.ppvPaymentInstructions)}" placeholder="ex.: envie o comprovante por aqui">
      </div>
      <div class="rea-field">
        <label for="rea-ppv-button-text">Texto do botão</label>
        <input id="rea-ppv-button-text" type="text" maxlength="64" data-field="ppv-button-text" value="${esc(state.ppvButtonText)}" placeholder="Desbloquear agora">
      </div>`
    : '<p class="rea-empty">Sem botão de pagamento: a prévia sai só com a legenda. Envie os dados de pagamento depois.</p>';
  const paidAction =
    paymentStatus === 'paid'
      ? '<span class="rea-badge is-green">Pago ✓ — mídia já liberada</span>'
      : `<button type="button" class="rea-btn is-primary is-block" data-action="ppv:paid" ${state.busy ? 'disabled' : ''}>
          ${state.busy ? 'Confirmando…' : 'Lead pagou — liberar mídia'}
        </button>
        <p class="rea-empty">Confirma o pagamento pendente e envia as fotos sem desfoque.</p>`;
  return `
    <div class="rea-section">
      <div class="rea-actions" style="margin-bottom:10px">
        <button type="button" class="rea-btn${state.ppvSource === 'catalog' ? ' is-primary' : ''}" data-action="ppv:source:catalog">Mídia do CRM</button>
        <button type="button" class="rea-btn${state.ppvSource === 'upload' ? ' is-primary' : ''}" data-action="ppv:source:upload">Do PC</button>
      </div>
      ${gallery}
      <div class="rea-field">
        <label for="rea-ppv-title">Título</label>
        <input id="rea-ppv-title" type="text" maxlength="120" data-field="ppv-title" value="${esc(state.ppvTitle)}" placeholder="${state.ppvSource === 'upload' ? 'ex.: pack exclusivo' : 'padrão da mídia'}">
      </div>
      ${
        state.ppvSource === 'upload'
          ? `<div class="rea-field">
              <label for="rea-ppv-tag">Tag na biblioteca</label>
              <input id="rea-ppv-tag" type="text" maxlength="24" data-field="ppv-tag" value="${esc(state.ppvTag)}" placeholder="rea">
            </div>`
          : ''
      }
      <div class="rea-field">
        <label for="rea-ppv-price">Preço</label>
        <div class="rea-row">
          <input id="rea-ppv-price" type="text" inputmode="decimal" data-field="ppv-price" value="${esc(state.ppvPrice)}" placeholder="99,00" style="flex:1">
          <select data-field="ppv-currency" style="width:96px">${currencyOptions}</select>
        </div>
      </div>
      <div class="rea-field">
        <label for="rea-ppv-caption">Mensagem antes da prévia</label>
        <textarea id="rea-ppv-caption" data-field="ppv-caption" placeholder="Texto que acompanha a prévia">${esc(state.ppvCaption)}</textarea>
      </div>
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>Botão de desbloqueio</strong>
          <span>${state.ppvButtonOn ? 'Botão de pagamento incluído na prévia' : 'Prévia sai sem botão'}</span>
        </div>
        <button type="button" class="rea-switch${state.ppvButtonOn ? ' is-on' : ''}" data-action="ppv:button:toggle" aria-label="Alternar botão"></button>
      </div>
      ${paymentBlock}
      <button type="button" class="rea-btn is-primary is-block" style="margin-top:12px" data-action="ppv:submit" ${state.busy ? 'disabled' : ''}>
        ${state.busy ? 'Enviando…' : 'Criar e enviar PPV'}
      </button>
    </div>
    <div class="rea-section">
      <h3 class="rea-section-title">Pagamento do lead</h3>
      ${paidAction}
    </div>`;
}

function seedAgentDraft(panelData: ReaAgentPanel, agentId?: string | null, keepDelay = false): void {
  const agent =
    panelData.agents.find((item) => item.id === agentId) ??
    panelData.agents.find((item) => item.id === state.agentDraft?.id) ??
    panelData.agents[0];
  if (!agent) {
    state.agentDraft = null;
    return;
  }
  const previousDelay = state.agentDraft?.aiReplyDelaySeconds;
  state.agentDraft = {
    id: agent.id,
    systemPrompt: agent.systemPrompt,
    model: agent.model ?? '',
    activationKeyword: agent.activationKeyword ?? '',
    handoffKeywords: agent.handoffKeywords.join(', '),
    temperature: String(agent.temperature),
    maxOutputTokens: String(agent.maxOutputTokens),
    startAiOnNewConversation: agent.startAiOnNewConversation,
    enabled: agent.enabled,
    aiReplyDelaySeconds:
      keepDelay && previousDelay ? previousDelay : String(panelData.aiReplyDelaySeconds),
  };
}

function renderAgentTab(): string {
  if (state.agentLoading && !state.agentPanel) {
    return '<p class="rea-empty">Carregando agente de IA…</p>';
  }
  const panelData = state.agentPanel;
  if (!panelData) {
    return `
      <p class="rea-empty">Não foi possível carregar o agente.</p>
      <button type="button" class="rea-btn" data-action="agent:reload">Tentar de novo</button>`;
  }
  if (!panelData.canManage) {
    return '<p class="rea-empty">Seu perfil não pode editar o agente de IA. Peça a um administrador do Nexo.</p>';
  }
  const draft = state.agentDraft;
  if (!draft) {
    return '<p class="rea-empty">Nenhum agente cadastrado no workspace. Crie um em Agentes no CRM.</p>';
  }
  const agentOptions = panelData.agents
    .map(
      (agent) =>
        `<option value="${esc(agent.id)}"${draft.id === agent.id ? ' selected' : ''}>${esc(agent.name)}${agent.enabled ? '' : ' (desligado)'}</option>`,
    )
    .join('');
  const iaActive = conversation()?.mode === 'ai';
  const usage = panelData.usage;
  const memories = state.fan?.memories ?? [];
  const usageBlock = usage
    ? `<div class="rea-section">
        <h3 class="rea-section-title">Consumo da IA do workspace</h3>
        <div class="rea-metrics">
          <div class="rea-metric"><strong>${esc(String(usage.calls))}</strong><span>chamadas</span></div>
          <div class="rea-metric"><strong>${esc(String(usage.tokens))}</strong><span>tokens</span></div>
          <div class="rea-metric"><strong>${esc(usd(Math.round(usage.costMicros / 10_000)))}</strong><span>custo</span></div>
        </div>
      </div>`
    : '';
  const memoryBlock = `<div class="rea-section">
    <h3 class="rea-section-title">Memória da IA sobre este lead</h3>
    <div class="rea-chips">${
      memories.length
        ? memories
            .map(
              (memory) =>
                `<span class="rea-chip">${esc(memory.content)}<button type="button" data-action="memory:remove:${esc(memory.id)}" aria-label="Remover memória" ${state.busy ? 'disabled' : ''}>×</button></span>`,
            )
            .join('')
        : '<span class="rea-chip">nada salvo ainda</span>'
    }</div>
    <div class="rea-row" style="margin-top:8px">
      <input type="text" maxlength="1000" data-field="memory-input" placeholder="Ex.: fala espanhol, prefere vídeos…" style="flex:1">
      <button type="button" class="rea-btn" data-action="memory:add" ${state.busy ? 'disabled' : ''}>Adicionar</button>
    </div>
  </div>`;
  return `
    <div class="rea-section">
      <div class="rea-field">
        <label for="rea-agent-pick">Agente</label>
        <select id="rea-agent-pick" data-field="agent-pick">${agentOptions}</select>
      </div>
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>Agente ativo</strong>
          <span>${draft.enabled ? 'Responde conforme as instruções abaixo' : 'Desligado: não responde sozinho'}</span>
        </div>
        <button type="button" class="rea-switch${draft.enabled ? ' is-on' : ''}" data-action="agent:toggle:enabled" aria-label="Alternar agente"></button>
      </div>
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>IA nesta conversa</strong>
          <span>${iaActive ? 'IA_ATIVA — responde sozinha' : 'HUMAN_ACTIVE — equipe no controle'}</span>
        </div>
        <button type="button" class="rea-switch${iaActive ? ' is-on' : ''}" data-action="toggle:ai" aria-label="Alternar IA" ${state.busy ? 'disabled' : ''}></button>
      </div>
      <div class="rea-field">
        <label for="rea-agent-prompt">Instruções do agente</label>
        <textarea id="rea-agent-prompt" data-field="agent-prompt" rows="12">${esc(draft.systemPrompt)}</textarea>
        <p class="rea-empty">${draft.systemPrompt.length}/6000 caracteres · mínimo 20</p>
      </div>
      <div class="rea-field">
        <label for="rea-agent-model">Modelo</label>
        <input id="rea-agent-model" type="text" maxlength="120" data-field="agent-model" value="${esc(draft.model)}" placeholder="padrão do workspace">
      </div>
      <div class="rea-field">
        <label for="rea-agent-activation">Palavra de ativação</label>
        <input id="rea-agent-activation" type="text" maxlength="40" data-field="agent-activation" value="${esc(draft.activationKeyword)}" placeholder="Hola agente">
      </div>
      <div class="rea-field">
        <label for="rea-agent-handoff">Palavras de handoff</label>
        <input id="rea-agent-handoff" type="text" data-field="agent-handoff" value="${esc(draft.handoffKeywords)}" placeholder="separadas por vírgula">
        <p class="rea-empty">Quando o lead usa uma delas, a conversa passa para a equipe.</p>
      </div>
      <div class="rea-toggle-row">
        <div class="rea-toggle-text">
          <strong>Assumir conversas novas</strong>
          <span>${draft.startAiOnNewConversation ? 'Liga a IA quando o lead chega' : 'IA só entra quando chamada'}</span>
        </div>
        <button type="button" class="rea-switch${draft.startAiOnNewConversation ? ' is-on' : ''}" data-action="agent:toggle:start" aria-label="Alternar início automático"></button>
      </div>
      <div class="rea-field">
        <label for="rea-agent-delay">Atraso da resposta (10–120 s)</label>
        <input id="rea-agent-delay" type="number" min="10" max="120" data-field="agent-delay" value="${esc(draft.aiReplyDelaySeconds)}">
        <p class="rea-empty">Vale para todo o workspace.</p>
      </div>
      <div class="rea-field">
        <label for="rea-agent-temperature">Temperatura (0–2)</label>
        <input id="rea-agent-temperature" type="text" inputmode="decimal" data-field="agent-temperature" value="${esc(draft.temperature)}" placeholder="0.7">
      </div>
      <div class="rea-field">
        <label for="rea-agent-max-tokens">Máx. tokens da resposta (40–4000)</label>
        <input id="rea-agent-max-tokens" type="number" min="40" max="4000" data-field="agent-max-tokens" value="${esc(draft.maxOutputTokens)}" placeholder="500">
      </div>
      <button type="button" class="rea-btn is-primary is-block" data-action="agent:save" ${state.busy ? 'disabled' : ''}>
        ${state.busy ? 'Salvando…' : 'Salvar agente'}
      </button>
    </div>
    ${memoryBlock}
    ${usageBlock}`;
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
  if (state.modal === 'link') return renderLinkModal();
  return '';
}

function renderBody(): void {
  if (!content) return;
  if (!state.peerId) {
    content.innerHTML = '<p class="rea-empty">Abra uma conversa, grupo ou canal para abrir o painel.</p>';
    return;
  }
  if (state.peerIsUser === false) {
    // Chamada/live nativas do Telegram funcionam mesmo sem sessão do CRM.
    if (!getSession()) {
      content.innerHTML =
        renderTelegramChatSection() +
        `<p class="rea-empty">Painel do CRM desconectado. Abra esta página pelo botão <em>Telegram</em> no Nexo para transmitir vídeos salvos.</p>`;
      return;
    }
    if (!state.live && !state.liveLoading && !state.liveError) void loadLive();
    const notice = state.notice ? `<p class="rea-chip rea-ok" style="margin-bottom:10px">${esc(state.notice)}</p>` : '';
    content.innerHTML = notice + renderLiveTab() + renderModal();
    return;
  }
  if (!getSession()) {
    content.innerHTML = `
      <div class="rea-empty-box">
        <p><strong>Painel desconectado.</strong></p>
        <p>Abra esta página pelo botão <em>Telegram</em> no Nexo para conectar seu login.</p>
        <a class="rea-btn" href="${CRM_URL}/login" target="_blank" rel="noreferrer">Abrir o Nexo</a>
      </div>`;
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
    // Sem lead o painel ainda serve para chamada e transmissão do próprio Telegram.
    if (state.tab === 'live') {
      if (!state.live && !state.liveLoading && !state.liveError) void loadLive();
      const notice = state.notice ? `<p class="rea-chip rea-ok" style="margin-bottom:10px">${esc(state.notice)}</p>` : '';
      content.innerHTML = notice + renderLiveTab() + renderModal();
      return;
    }
    content.innerHTML = `
      <p class="rea-empty">Este contato ainda não está no CRM.</p>
      <p class="rea-empty">A primeira mensagem recebida cria o lead automaticamente.</p>
      <button type="button" class="rea-btn" data-action="tab:live">Abrir Live e chamada</button>
      <button type="button" class="rea-btn" data-action="refresh">Atualizar</button>`;
    return;
  }
  if (state.tab === 'agent' && !state.agentPanel && !state.agentLoading) {
    void loadAgent();
  }
  if (state.tab === 'live' && !state.live && !state.liveLoading && !state.liveError) {
    void loadLive();
  }
  const notice = state.notice ? `<p class="rea-chip rea-ok" style="margin-bottom:10px">${esc(state.notice)}</p>` : '';
  const tabBody =
    state.tab === 'live'
      ? renderLiveTab()
      : state.tab === 'automation'
        ? renderAutomation()
        : state.tab === 'sales'
          ? renderSales()
          : state.tab === 'media'
            ? renderMedia()
            : state.tab === 'ppv'
              ? renderPpvTab()
              : state.tab === 'agent'
                ? renderAgentTab()
                : renderInfo();
  content.innerHTML = notice + tabBody + renderModal();
}

function render(): void {
  if (!panel) return;
  panel.classList.toggle('is-open', state.open);
  launcher?.classList.toggle('is-open', state.open);
  document.body.classList.toggle('rea-panel-open', state.open);
  renderTabs();
  paintIdentity();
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
  if (state.peerIsUser === false) {
    // Grupo/canal não tem lead no CRM; a aba Live carrega sozinha.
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
      if (paidMedia?.defaultCurrency) state.ppvCurrency = paidMedia.defaultCurrency;
      else if (currency) state.ppvCurrency = currency;
    }
  } catch (error) {
    state.fan = null;
    state.error = error instanceof Error ? error.message : 'Falha ao carregar o lead';
  } finally {
    state.loading = false;
    render();
  }
}

export function setPeer(peerId: string | null, info?: ReaPeerInfo, isUser?: boolean): void {
  if (info) {
    state.info = info;
    if (isUser !== undefined) state.peerIsUser = isUser;
    if (panel) render();
    return;
  }
  if (state.peerId === peerId) {
    if (isUser !== undefined && state.peerIsUser !== isUser) {
      state.peerIsUser = isUser;
      if (panel) render();
    }
    return;
  }
  state.peerId = peerId;
  state.peerIsUser = isUser ?? null;
  // DM abre no lead; grupo/canal abre direto na chamada/transmissão.
  state.tab = isUser === false ? 'live' : 'info';
  state.live = null;
  state.liveLoading = false;
  state.liveBusy = false;
  state.liveNotice = null;
  state.liveError = null;
  state.info = null;
  state.fan = null;
  state.error = null;
  state.notice = null;
  state.modal = null;
  state.ppvMediaId = null;
  state.ppvFiles = [];
  state.ppvTitle = '';
  state.ppvTag = '';
  state.ppvPrice = '';
  state.ppvCaption = '';
  state.ppvButtonText = '';
  state.ppvPaymentData = '';
  state.ppvPaymentInstructions = '';
  state.mediaFile = null;
  state.mediaCaption = '';
  state.agentPanel = null;
  state.agentDraft = null;
  state.agentLoading = false;
  // Troca de chat NÃO derruba a chamada em andamento: a câmera virtual (vídeo
  // salvo) segue transmitindo ao Telegram mesmo com o painel olhando outro
  // peer. Só é desligada de verdade quando a chamada já fechou (vídeo terminou
  // ou encerrada), senão o vídeo congelaria no lead ao navegar.
  if (!activeCallExists()) {
    stopVirtualCamera();
    virtualCallSeen = false;
    liveProgressSnapshot = null;
    state.callVirtualConfigId = '';
    state.callVirtualName = null;
  }
  state.callBusy = false;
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
    // sem isto o painel ficava preso em "Salvando…" depois de assumir/devolver
    state.busy = false;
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

async function uploadMediaFromPc(): Promise<void> {
  if (!state.peerId || !state.mediaFile) return;
  await mutate(async () => {
    await uploadChatMedia(state.peerId!, state.mediaFile!, state.mediaCaption);
    state.mediaFile = null;
    state.mediaCaption = '';
  }, 'Arquivo enviado ao Telegram.');
}

function addMemory(): void {
  const input = panel?.querySelector('[data-field="memory-input"]') as HTMLInputElement | null;
  const content = (input?.value ?? '').trim();
  if (!state.peerId || !content) return;
  void mutate(async () => {
    await addContactMemory(state.peerId!, content);
  }, 'Memória da IA adicionada.');
}

async function removeMemory(memoryId: string): Promise<void> {
  if (!state.peerId || !memoryId) return;
  await mutate(async () => {
    await deleteContactMemory(state.peerId!, memoryId);
  }, 'Memória removida.');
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
  const first = state.fan?.ppv?.items[0];
  state.linkTarget = first ? `item:${first.id}` : state.fan?.ppv?.bundles[0] ? `bundle:${state.fan.ppv.bundles[0].id}` : '';
  state.linkNote = '';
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
  const title = state.ppvTitle.trim();
  const buttonOn = state.ppvButtonOn;
  const buttonText = state.ppvButtonText.trim();
  const paymentData = state.ppvPaymentData.trim();
  const paymentInstructions = state.ppvPaymentInstructions.trim();
  const peerId = state.peerId;
  state.error = null;
  state.notice = null;
  setBusy(true);
  try {
    let label = '';
    if (state.ppvSource === 'upload') {
      if (!state.ppvFiles.length) throw new Error('Escolha as fotos do PPV no seu PC.');
      const form = new FormData();
      for (const file of state.ppvFiles) form.append('file', file);
      form.set('priceCents', String(priceCents));
      form.set('currency', state.ppvCurrency);
      if (!buttonOn) form.set('noPayment', 'true');
      if (buttonOn && paymentData) form.set('paymentData', paymentData);
      if (buttonOn && paymentInstructions) form.set('paymentInstructions', paymentInstructions);
      if (caption) form.set('caption', caption);
      if (title) form.set('title', title);
      if (state.ppvTag.trim()) form.set('tag', state.ppvTag.trim());
      if (buttonText) form.set('unlockButtonText', buttonText);
      const result = await sendPpvUpload(peerId, form);
      label = result.priceLabel;
    } else {
      if (!state.ppvMediaId) throw new Error('Escolha uma mídia paga do CRM.');
      const result = await sendPpv(peerId, {
        mediaId: state.ppvMediaId,
        priceCents,
        currency: state.ppvCurrency,
        paymentData: buttonOn ? paymentData || undefined : undefined,
        paymentInstructions: buttonOn ? paymentInstructions || undefined : undefined,
        productName: title || undefined,
        unlockButtonText: buttonText || undefined,
        noPayment: buttonOn ? undefined : true,
        ctaText: caption || undefined,
      });
      label = result.priceLabel;
    }
    state.ppvMediaId = null;
    state.ppvFiles = [];
    state.ppvTitle = '';
    state.ppvTag = '';
    state.ppvPrice = '';
    state.ppvCaption = '';
    state.ppvButtonText = '';
    state.notice = `PPV enviado${label ? ` — ${label}` : ''}.`;
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Falha ao enviar o PPV';
  } finally {
    state.busy = false;
    await refresh();
  }
}

async function confirmLeadPaid(): Promise<void> {
  if (!state.peerId) return;
  await mutate(async () => {
    const result = await markLeadPaid(state.peerId!);
    if (result.deliveryError) throw new Error(result.deliveryError);
  }, 'Pagamento confirmado — mídia liberada sem desfoque.');
}

async function loadAgent(force = false): Promise<void> {
  if (!state.peerId || (!force && state.agentPanel)) return;
  state.agentLoading = true;
  render();
  try {
    const data = await loadAgentPanel(state.peerId);
    state.agentPanel = data;
    seedAgentDraft(data, state.agentDraft?.id ?? null, true);
    state.error = null;
  } catch (error) {
    state.agentPanel = null;
    state.error = error instanceof Error ? error.message : 'Falha ao carregar o agente';
  } finally {
    state.agentLoading = false;
    render();
  }
}

async function saveAgent(): Promise<void> {
  const draft = state.agentDraft;
  if (!draft) return;
  const delay = Number(draft.aiReplyDelaySeconds);
  if (!Number.isInteger(delay) || delay < 10 || delay > 120) {
    state.error = 'Atraso da resposta deve ser um inteiro entre 10 e 120 segundos.';
    render();
    return;
  }
  const temperature = Number(draft.temperature.replace(',', '.'));
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    state.error = 'Temperatura deve estar entre 0 e 2.';
    render();
    return;
  }
  const maxOutputTokens = Number(draft.maxOutputTokens);
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 40 || maxOutputTokens > 4000) {
    state.error = 'Máx. de tokens deve ser um inteiro entre 40 e 4000.';
    render();
    return;
  }
  const patch: ReaAgentPatch = {
    systemPrompt: draft.systemPrompt.trim(),
    model: draft.model.trim() || null,
    activationKeyword: draft.activationKeyword.trim() || null,
    handoffKeywords: draft.handoffKeywords
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 20),
    temperature,
    maxOutputTokens,
    startAiOnNewConversation: draft.startAiOnNewConversation,
    enabled: draft.enabled,
  };
  state.error = null;
  state.notice = null;
  setBusy(true);
  try {
    const result = await saveAgentConfig({ agentId: draft.id, patch, aiReplyDelaySeconds: delay });
    if (state.agentPanel && result.agent) {
      const updated = result.agent;
      state.agentPanel = {
        ...state.agentPanel,
        aiReplyDelaySeconds: result.aiReplyDelaySeconds,
        agents: state.agentPanel.agents.map((agent) => (agent.id === updated.id ? updated : agent)),
      };
      seedAgentDraft(state.agentPanel, draft.id, true);
    }
    state.notice = 'Agente salvo.';
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Falha ao salvar o agente';
  } finally {
    state.busy = false;
    render();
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

async function loadLive(force = false, quiet = false): Promise<void> {
  if (!getSession()) {
    render();
    return;
  }
  if (state.liveLoading || state.liveBusy) return;
  if (state.live && !force) return;
  const before = state.live ? JSON.stringify(state.live) : null;
  state.liveLoading = true;
  if (!quiet) {
    state.liveError = null;
    render();
  }
  try {
    const data = await loadLivePanel();
    state.live = data;
    state.liveError = null;
    if (!state.liveConfigId || !data.configs.some((item) => item.id === state.liveConfigId)) {
      state.liveConfigId = data.configs[0]?.id ?? '';
    }
    if (!state.liveChatId || !data.channels.some((item) => item.id === state.liveChatId)) {
      state.liveChatId = data.channels[0]?.id ?? '';
    }
    if (
      state.liveMediaId &&
      !(data.videos ?? []).some((item) => item.id === state.liveMediaId)
    ) {
      state.liveMediaId = '';
    }
  } catch (error) {
    state.liveError = error instanceof Error ? error.message : 'Falha ao carregar a transmissão';
  } finally {
    state.liveLoading = false;
    const after = state.live ? JSON.stringify(state.live) : null;
    if (!quiet || after !== before || state.liveError) render();
  }
}

async function startVideoCall(): Promise<void> {
  if (!state.peerId || state.callBusy) return;
  const userId = Number(state.peerId);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    state.notice = 'Contato inválido para chamada de vídeo.';
    render();
    return;
  }
  const name = state.info?.name ?? 'o contato';
  const config = state.live?.configs.find((item) => item.id === state.callVirtualConfigId) ?? null;
  state.notice = null;
  state.callBusy = true;
  render();
  try {
    if (config) {
      const url = await reaMediaUrl(config.mediaId);
      await startVirtualCamera(
        url,
        virtualOptionsFor(config, config.mediaTitle || config.name, config.name),
      );
      state.callVirtualName = config.name;
      virtualCallSeen = false;
    } else if (state.callVirtualName) {
      stopVirtualCamera();
      state.callVirtualName = null;
    }
    await appImManager.callUser(userId, 'video');
    state.notice = config
      ? `Chamada iniciada com "${config.name}" no lugar da câmera.`
      : `Chamada de vídeo iniciada para ${name}.`;
  } catch (error) {
    if (config) {
      stopVirtualCamera();
      state.callVirtualName = null;
    }
    state.notice =
      error instanceof Error ? error.message : 'Falha ao iniciar a chamada de vídeo';
  } finally {
    state.callBusy = false;
    render();
  }
}

/**
 * Módulo 2: entra no videochat do Telegram com o vídeo salvo escolhido no
 * lugar da câmera. O vídeo é ligado antes do join para o Telegram receber a
 * faixa virtual já na entrada da chamada.
 */
async function startNativeVideoChat(): Promise<void> {
  const peerId = appImManager.chat?.peerId;
  if (!peerId || peerId.isUser()) {
    state.liveError = 'Abra um grupo ou canal para iniciar o videochat.';
    render();
    return;
  }
  if (state.liveBusy) return;
  if (!state.live && !state.liveLoading) await loadLive(true);
  const { video, config } = selectedLiveVideo();
  // Configuração "Sem vídeo": só temporizador + tela de chat; sem câmera virtual.
  const semVideo = Boolean(
    config && !config.mediaId && config.chatWaitingEnabled && config.waitingSeconds > 0,
  );
  if (!video && !semVideo) {
    state.liveError = state.live
      ? 'Escolha o vídeo salvo que vai ao ar no videochat.'
      : 'Não foi possível carregar os vídeos do CRM.';
    render();
    return;
  }
  const name = state.info?.name ?? 'o chat';
  state.liveBusy = true;
  state.liveError = null;
  state.liveNotice = null;
  render();
  try {
    if (semVideo) {
      // Entra sem vídeo nenhum; a chamada termina quando a espera acaba.
      await appImManager.joinGroupCall(peerId, undefined, { joinVideo: false, joinAsSelf: true });
      state.semVideo = {
        configName: config!.name,
        startedAt: Date.now(),
        endAt: Date.now() + (config!.waitingSeconds ?? 0) * 1000,
      };
      virtualCallSeen = false;
      state.liveNotice = `Sem vídeo · videochat aberto em ${name} com a tela de espera; a chamada termina em ${formatWait(config!.waitingSeconds)}.`;
      return;
    }
    const url = await reaMediaUrl(video!.id);
    await startVirtualCamera(
      url,
      virtualOptionsFor(config, video!.title, config?.name ?? 'Sem configuração', true),
    );
    state.callVirtualName = video!.title;
    virtualCallSeen = false;
    // Tela de espera com chat: entra com o sender de vídeo no join (joinVideo:true
    // cria o source no SFU) e publica o vídeo como parado durante a espera, para o
    // remoto ver avatar/nada. No fim da espera, onWaitingEnded reativa o vídeo.
    const chatWait =
      Boolean(config?.chatWaitingEnabled) && (config?.waitingSeconds ?? 0) > 0;
    try {
      // O som do vídeo sai através da conta do canal: sem tela de espera com chat,
      // a conta já entra DESMUTADA para o áudio do vídeo chegar desde o início.
      // Com "tela de espera com chat" a conta entra mutada (silêncio durante a
      // espera) e se desmuta sozinha em onWaitingEnded, quando o vídeo entra.
      await appImManager.joinGroupCall(peerId, undefined, {
        joinVideo: true,
        joinAsSelf: true,
        muted: chatWait,
      });
      // O som do vídeo sai pela conta do canal: garantimos que a conta está
      // desmutada no SFU assim que entra, em TODAS as modalidades com vídeo —
      // não só na "tela de espera com chat" (que se desmuta em onWaitingEnded).
      // Sem isto, "tela de espera + vídeo" ficava mutada e sem som do vídeo.
      const group = groupCallsController.groupCall;
      if (group) {
        await group
          .changeUserMuted(NULL_PEER_ID, false)
          .catch(() => {});
        if (chatWait) {
          await group.editParticipant(group.participant, { videoStopped: true }).catch(() => {});
        }
      }
    } catch (error) {
      stopVirtualCamera();
      state.callVirtualName = null;
      throw error;
    }
    state.liveNotice = `Módulo 2 · Videochat aberto em ${name} com "${video!.title}" no lugar da câmera.`;
  } catch (error) {
    stopVirtualCamera();
    state.callVirtualName = null;
    state.semVideo = null;
    state.liveError =
      error instanceof Error ? error.message : 'Falha ao abrir o videochat do Telegram';
  } finally {
    state.liveBusy = false;
    render();
  }
}

/** Live RTMP nativa do Telegram: abre URL/chave e cria a chamada no canal. */
async function openNativeRtmp(): Promise<void> {
  const peerId = appImManager.chat?.peerId;
  if (!peerId || peerId.isUser()) {
    state.liveError = 'Abra um canal para iniciar a transmissão do Telegram.';
    render();
    return;
  }
  if (!IS_LIVE_STREAM_SUPPORTED) {
    state.liveError = 'A live RTMP nativa precisa do service worker neste navegador.';
    render();
    return;
  }
  try {
    const { showRtmpStartStreamPopup } = await import('@components/rtmp/adminPopup');
    showRtmpStartStreamPopup({ peerId });
  } catch (error) {
    state.liveError =
      error instanceof Error ? error.message : 'Falha ao abrir a transmissão do Telegram';
    render();
  }
}

/** Envia o start ao CRM e atualiza a lista de transmissões. */
async function beginBroadcast(
  configId: string,
  channel: ReaLiveChannel,
  mediaId: string,
): Promise<void> {
  if (state.liveBusy) return;
  state.liveBusy = true;
  state.liveError = null;
  state.liveNotice = null;
  render();
  try {
    const result = await startReaBroadcast({ configId, chatRowId: channel.id, mediaId });
    state.liveNotice = `Transmissão iniciada em ${channel.title}.`;
    const data = state.live;
    if (data) {
      state.live = {
        ...data,
        broadcasts: [
          result.broadcast,
          ...data.broadcasts.filter((item) => item.id !== result.broadcast.id),
        ],
      };
    }
  } catch (error) {
    state.liveError = error instanceof Error ? error.message : 'Falha ao iniciar a transmissão';
  } finally {
    state.liveBusy = false;
    const failure = state.liveError;
    await loadLive(true, true);
    if (failure) state.liveError = failure;
    render();
  }
}

async function startLiveBroadcast(): Promise<void> {
  const data = state.live;
  if (!data || state.liveBusy) return;
  const config = data.configs.find((item) => item.id === state.liveConfigId);
  const channel = data.channels.find((item) => item.id === state.liveChatId);
  if (!config) {
    state.liveError = 'Escolha uma configuração de transmissão.';
    render();
    return;
  }
  const mediaId = state.liveMediaId || config.mediaId;
  if (!mediaId || !(data.videos ?? []).some((item) => item.id === mediaId)) {
    state.liveError = 'Escolha o vídeo da transmissão.';
    render();
    return;
  }
  if (!channel) {
    state.liveError = 'Escolha um canal ou grupo de destino.';
    render();
    return;
  }
  await beginBroadcast(config.id, channel, mediaId);
}

/** Botão do canal aberto: transmite já, com o vídeo e ajustes escolhidos. */
async function startCurrentChannelLive(): Promise<void> {
  if (state.liveBusy) return;
  if (!state.live) await loadLive(true);
  const data = state.live;
  if (!data) {
    state.liveError = 'Não foi possível carregar os vídeos e canais do CRM.';
    render();
    return;
  }
  const config = data.configs.find((item) => item.id === state.liveConfigId) ?? data.configs[0];
  if (!config) {
    state.liveError = 'Nenhuma configuração de transmissão no CRM. Crie uma em Transmissão ao Vivo.';
    render();
    return;
  }
  const mediaId = state.liveMediaId || config.mediaId;
  if (!mediaId || !(data.videos ?? []).some((item) => item.id === mediaId)) {
    state.liveError = 'Escolha o vídeo da live.';
    render();
    return;
  }
  const channel = currentChannelRow();
  if (!channel) {
    state.liveError = 'Este chat não está sincronizado no CRM. Conecte-o em Inboxes → Canais.';
    render();
    return;
  }
  await beginBroadcast(config.id, channel, mediaId);
}

async function stopLiveBroadcast(broadcastId: string): Promise<void> {
  if (!broadcastId || state.liveBusy) return;
  state.liveBusy = true;
  state.liveError = null;
  state.liveNotice = null;
  render();
  try {
    await stopReaBroadcast(broadcastId);
    state.liveNotice = 'Transmissão encerrada.';
  } catch (error) {
    state.liveError = error instanceof Error ? error.message : 'Falha ao encerrar a transmissão';
  } finally {
    state.liveBusy = false;
    const failure = state.liveError;
    await loadLive(true, true);
    if (failure) state.liveError = failure;
    render();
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

  // Roda do mouse na faixa de abas rola na horizontal (o trackpad já rola;
  // sem isso, abas escondidas só apareciam com Shift+scroll).
  tabsHost?.addEventListener('wheel', (event) => {
    const host = tabsHost;
    if (!host || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (host.scrollWidth <= host.clientWidth) return;
    host.scrollLeft += event.deltaY;
    event.preventDefault();
  }, { passive: false });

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
    } else if (action === 'ppv:button:toggle') {
      state.ppvButtonOn = !state.ppvButtonOn;
      render();
    } else if (action === 'ppv:submit') {
      void submitPpv();
    } else if (action === 'ppv:paid') {
      void confirmLeadPaid();
    } else if (action === 'agent:reload') {
      state.agentPanel = null;
      void loadAgent(true);
    } else if (action === 'agent:save') {
      void saveAgent();
    } else if (action === 'agent:toggle:enabled') {
      if (state.agentDraft) {
        state.agentDraft.enabled = !state.agentDraft.enabled;
        render();
      }
    } else if (action === 'agent:toggle:start') {
      if (state.agentDraft) {
        state.agentDraft.startAiOnNewConversation = !state.agentDraft.startAiOnNewConversation;
        render();
      }
    } else if (action === 'link:submit') {
      void submitLink();
    } else if (action.startsWith('media:send:')) {
      void sendLibraryMedia(action.slice(11));
    } else if (action === 'media:upload') {
      void uploadMediaFromPc();
    } else if (action === 'memory:add') {
      addMemory();
    } else if (action.startsWith('memory:remove:')) {
      void removeMemory(action.slice(14));
    } else if (action === 'live:reload') {
      state.live = null;
      state.liveError = null;
      void loadLive(true);
    } else if (action === 'live:call') {
      void startVideoCall();
    } else if (action === 'virtual:stop') {
      stopVirtualCamera();
      state.callVirtualName = null;
      state.notice = 'Câmera virtual desligada; a próxima chamada usa a câmera do navegador.';
      render();
    } else if (action === 'virtual:endcall') {
      endActiveCallFromPanel();
    } else if (action === 'native:videochat') {
      void startNativeVideoChat();
    } else if (action === 'native:rtmp') {
      void openNativeRtmp();
    } else if (action === 'live:start') {
      void startLiveBroadcast();
    } else if (action === 'live:start-current') {
      void startCurrentChannelLive();
    } else if (action.startsWith('live:stop:')) {
      void stopLiveBroadcast(action.slice(10));
    }
  });

  panel.addEventListener('input', (event) => {
    const field = (event.target as HTMLElement).getAttribute('data-field');
    if (!field) return;
    const value = inputValue(event.target);
    const draft = state.agentDraft;
    if (field === 'ppv-price') state.ppvPrice = value;
    else if (field === 'ppv-caption') state.ppvCaption = value;
    else if (field === 'ppv-title') state.ppvTitle = value;
    else if (field === 'ppv-tag') state.ppvTag = value;
    else if (field === 'ppv-button-text') state.ppvButtonText = value;
    else if (field === 'ppv-payment-data') state.ppvPaymentData = value;
    else if (field === 'ppv-payment-instructions') state.ppvPaymentInstructions = value;
    else if (field === 'media-caption') state.mediaCaption = value;
    else if (field === 'link-note') state.linkNote = value;
    else if (draft && field === 'agent-prompt') draft.systemPrompt = value;
    else if (draft && field === 'agent-model') draft.model = value;
    else if (draft && field === 'agent-activation') draft.activationKeyword = value;
    else if (draft && field === 'agent-handoff') draft.handoffKeywords = value;
    else if (draft && field === 'agent-delay') draft.aiReplyDelaySeconds = value;
    else if (draft && field === 'agent-temperature') draft.temperature = value;
    else if (draft && field === 'agent-max-tokens') draft.maxOutputTokens = value;
  });

  panel.addEventListener('change', (event) => {
    const element = event.target as HTMLElement;
    const field = element.getAttribute('data-field');
    if (!field) return;
    if (field === 'stage') saveStage(inputValue(element));
    else if (field === 'ppv-currency') state.ppvCurrency = inputValue(element);
    else if (field === 'media-file') {
      const input = element as HTMLInputElement;
      state.mediaFile = input.files?.[0] ?? null;
      render();
    } else if (field === 'link-target') state.linkTarget = inputValue(element);
    else if (field === 'agent-pick') {
      const picked = inputValue(element);
      if (state.agentPanel) {
        seedAgentDraft(state.agentPanel, picked, true);
        render();
      }
    } else if (field === 'ppv-files') {
      const input = element as HTMLInputElement;
      state.ppvFiles = input.files ? Array.from(input.files) : [];
      render();
    } else if (field === 'live-config') {
      state.liveConfigId = inputValue(element);
      render();
    } else if (field === 'live-media') {
      state.liveMediaId = inputValue(element);
      render();
    } else if (field === 'live-chat') {
      state.liveChatId = inputValue(element);
      render();
    } else if (field === 'call-virtual') {
      state.callVirtualConfigId = inputValue(element);
      render();
    }
  });

  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const field = (event.target as HTMLElement).getAttribute('data-field');
    if (field === 'tag-input') {
      event.preventDefault();
      addTag();
    } else if (field === 'memory-input') {
      event.preventDefault();
      addMemory();
    }
  });

  render();

  window.setInterval(() => {
    if (!state.open || state.tab !== 'live' || !state.live || state.liveBusy) return;
    void loadLive(true, true);
  }, 12_000);

  // Câmera virtual: atualiza o quadro de análise a cada segundo e encerra o
  // estado quando a chamada termina por qualquer lado.
  window.setInterval(() => {
    if (state.open && state.tab === 'live' && liveProgressSnapshot) {
      const bar = panel?.querySelector('[data-live-progress]');
      if (bar) {
        bar.outerHTML = progressHtml(
          activePlayback(liveProgressSnapshot.broadcast, Date.now(), liveProgressSnapshot.at),
          ' data-live-progress',
        );
      }
    }
    if (!getVirtualCameraStatus()) {
      virtualCallSeen = false;
    } else if (activeCallExists()) {
      virtualCallSeen = true;
    } else if (virtualCallSeen) {
      virtualCallSeen = false;
      stopVirtualCamera();
      state.callVirtualName = null;
      if (state.peerIsUser === false) state.liveNotice = 'Chamada encerrada.';
      else state.notice = 'Chamada encerrada.';
      render();
      return;
    }
    // "Sem vídeo": encerra a chamada quando a espera acaba.
    if (state.semVideo) {
      if (Date.now() >= state.semVideo.endAt) {
        const label = `Sem vídeo · "${state.semVideo.configName}"`;
        void hangUpActiveCall().finally(() => {
          state.semVideo = null;
          state.callVirtualName = null;
          virtualCallSeen = false;
          if (state.peerIsUser === false) state.liveNotice = `${label}: chamada encerrada.`;
          else state.notice = `${label}: chamada encerrada.`;
          render();
        });
        return;
      }
    }
    if (state.open && state.tab === 'live') {
      const host = panel?.querySelector('[data-live-module2]');
      if (host) {
        if (getVirtualCameraStatus()) {
          const card = host.querySelector('.rea-virtual-card');
          if (card) card.innerHTML = virtualStatusCardInner();
        }
        const svCard = host.querySelector('.rea-semvideo-card');
        const svHtml = semVideoStatusCard();
        if (state.semVideo && svCard) {
          svCard.outerHTML = svHtml;
        } else if (state.semVideo && !svCard) {
          host.insertAdjacentHTML('beforeend', svHtml);
        } else if (!state.semVideo && svCard) {
          svCard.remove();
        }
      }
    }
  }, 1_000);
}

