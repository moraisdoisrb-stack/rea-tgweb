/**
 * Ponte do painel Nexo com o CRM, dentro do cliente Telegram.
 * - Ticket vem por `?rea=` (2 min) e é trocado por um token de sessão.
 * - O token não dá acesso ao Telegram: a sessão MTProto continua só no navegador.
 * - A conta ativa (`myId`) viaja em toda chamada: o CRM tem uma conta por slot.
 */
import appImManager from '@lib/appImManager';

export type ReaSession = {
  token: string;
  expiresAt: string;
  operator: { id: string; name: string | null; email: string };
  workspace: { id: string; name: string };
  role: string;
};

export type ReaConversation = {
  id: string;
  mode: 'ai' | 'human';
  status: string;
  paymentStatus: 'pending' | 'paid' | null;
  followUpState: 'ACTIVE' | 'PAUSED_COLD';
  nextFollowUpAt: string | null;
  summary: string | null;
  lastMessageAt: string | null;
  lastAiMessageAt: string | null;
  assignedName: string | null;
};

export type ReaLead = {
  id: string;
  displayName: string;
  tags: string[];
  stage: string;
  language: string | null;
  optOut: boolean;
  profile: Record<string, unknown>;
  firstSeenAt: string;
  lastSeenAt: string | null;
  conversation: ReaConversation | null;
};

export type ReaInsights = {
  currency: string;
  totalSpendUsdCents: number;
  purchases: number;
  avgOrderUsdCents: number;
  lastPurchaseAt: string | null;
};

export type ReaMemory = {
  id: string;
  content: string;
  source: string;
  authorName: string | null;
  createdAt: string;
};

export type ReaScript = { id: string; title: string; body: string };

export type ReaAutomation = { id: string; name: string; trigger: string };

export type ReaTransaction = {
  id: string;
  status: string;
  amountCents: number;
  currency: string;
  productName: string | null;
  createdAt: string;
  paidAt: string | null;
};

export type ReaLibraryMedia = {
  id: string;
  title: string;
  type: string;
  url: string | null;
  blurredUrl: string | null;
};

export type ReaPaidMedia = {
  id: string;
  title: string;
  blurredUrl: string | null;
  defaultPriceCents: number | null;
  defaultCurrency: string | null;
  defaultPaymentMethodId: string | null;
};

export type ReaMethod = { id: string; name: string; type: string; currency: string };

export type ReaPpvOptions = {
  items: { id: string; title: string; priceCents: number; currency?: string }[];
  bundles: { id: string; title: string; priceCents: number; itemCount: number }[];
};

export type ReaAgentView = {
  id: string;
  name: string;
  description: string | null;
  model: string | null;
  systemPrompt: string;
  temperature: number;
  maxOutputTokens: number;
  persona: { tone: string; style: string; language: string; boundaries: string };
  handoffKeywords: string[];
  activationKeyword: string | null;
  startAiOnNewConversation: boolean;
  enabled: boolean;
};

export type ReaAgentPanel = {
  agents: ReaAgentView[];
  aiReplyDelaySeconds: number;
  conversation: { id: string; mode: string; status: string; paymentStatus: string | null } | null;
  canManage: boolean;
  usage: ReaUsage | null;
};

export type ReaUsage = {
  calls: number;
  tokens: number;
  costMicros: number;
};

export type ReaAgentPatch = {
  name?: string;
  description?: string | null;
  model?: string | null;
  systemPrompt?: string;
  temperature?: number;
  maxOutputTokens?: number;
  handoffKeywords?: string[];
  activationKeyword?: string | null;
  startAiOnNewConversation?: boolean;
  enabled?: boolean;
};

export type ReaFan = {
  lead: ReaLead | null;
  insights?: ReaInsights;
  memories?: ReaMemory[];
  scripts?: ReaScript[];
  automations?: ReaAutomation[];
  transactions?: ReaTransaction[];
  media?: { library: ReaLibraryMedia[]; paid: ReaPaidMedia[] };
  methods?: ReaMethod[];
  ppv?: ReaPpvOptions | null;
  permissions?: { canWrite: boolean; canSend: boolean; canSendPaid: boolean };
};

export type ReaResult = {
  message: unknown;
  conversation: unknown;
  duplicate?: boolean;
};

const STORAGE_KEY = 'rea.session';
/**
 * Link de conexão do workspace (`?conn=`): vale meses, fica no localStorage e
 * registra as contas conectadas em qualquer navegador; também renova a sessão
 * do painel quando o token de acesso expira.
 */
const CONNECT_KEY = 'rea.connect';

export const CRM_URL = (
  (import.meta.env.VITE_REA_CRM_URL as string | undefined) || 'https://hot-agent.up.railway.app'
).replace(/\/+$/, '');

let session: ReaSession | null = null;

function readStored(): ReaSession | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ReaSession;
    if (!parsed?.token || Date.parse(parsed.expiresAt) <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getSession(): ReaSession | null {
  session ||= readStored();
  return session;
}

export function clearSession(): void {
  session = null;
  window.sessionStorage.removeItem(STORAGE_KEY);
}

export function setConnectKey(key: string): void {
  try {
    window.localStorage.setItem(CONNECT_KEY, key);
  } catch {
    // storage bloqueado: o link vale só para esta visita
  }
}

export function getConnectKey(): string | null {
  try {
    return window.localStorage.getItem(CONNECT_KEY);
  } catch {
    return null;
  }
}

async function exchangeConnect(connect: string): Promise<ReaSession | null> {
  try {
    const response = await fetch(`${CRM_URL}/api/rea/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connect }),
      credentials: 'omit',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as ReaSession;
    if (!data?.token) return null;
    session = data;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return data;
  } catch {
    return null;
  }
}

let connecting: Promise<ReaSession | null> | null = null;

/** A sessão do painel, renovada pelo link de conexão quando o token expira. */
export function ensureReaSession(): Promise<ReaSession | null> {
  const current = getSession();
  if (current) return Promise.resolve(current);
  const connect = getConnectKey();
  if (!connect) return Promise.resolve(null);
  connecting ||= exchangeConnect(connect).finally(() => {
    connecting = null;
  });
  return connecting;
}

export async function exchangeTicket(ticket: string): Promise<ReaSession | null> {
  try {
    const response = await fetch(`${CRM_URL}/api/rea/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket }),
      credentials: 'omit',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as ReaSession;
    if (!data?.token) return null;
    session = data;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return data;
  } catch {
    return null;
  }
}

/** Conta Telegram logada nesta aba (userId numérico como texto). */
export function currentAccountUserId(): string | null {
  const myId = appImManager.myId;
  return myId ? String(myId) : null;
}

async function reaFetchResponse(path: string, init?: RequestInit, timeoutMs = 30_000): Promise<Response> {
  const current = await ensureReaSession();
  if (!current) throw new Error('Abra esta página pelo botão Telegram no Nexo');
  const isForm = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  // Sem prazo, um CRM que aceita a conexão e não responde deixa o botão em
  // "Enviando…" para sempre; o abort devolve o controle com a causa.
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${CRM_URL}${path}`, {
      ...init,
      headers: {
        ...(init?.body && !isForm ? { 'content-type': 'application/json' } : {}),
        ...init?.headers,
        authorization: `Bearer ${current.token}`,
      },
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch (cause) {
    if (controller.signal.aborted) {
      throw new Error(`O CRM não respondeu em ${Math.round(timeoutMs / 1000)} s. Tente de novo.`);
    }
    throw cause;
  } finally {
    window.clearTimeout(timer);
  }
}

async function reaFetch<T>(path: string, init?: RequestInit, timeoutMs = 30_000): Promise<T> {
  const response = await reaFetchResponse(path, init, timeoutMs);
  if (response.status === 401) {
    clearSession();
    throw new Error('Sessão expirada. Abra de novo pelo Nexo.');
  }
  const data = (await response.json().catch((): null => null)) as
    | { error?: { message?: string } }
    | null;
  if (!response.ok) throw new Error(data?.error?.message || `Erro ${response.status}`);
  return data as T;
}

function accountQuery(): string {
  const accountUserId = currentAccountUserId();
  return accountUserId ? `&accountUserId=${encodeURIComponent(accountUserId)}` : '';
}

function accountBody(): { accountUserId?: string } {
  const accountUserId = currentAccountUserId();
  return accountUserId ? { accountUserId } : {};
}

function peerQuery(peerId: string): string {
  return `peerId=${encodeURIComponent(peerId)}`;
}

export function loadFan(peerId: string): Promise<ReaFan> {
  return reaFetch(`/api/rea/fan?${peerQuery(peerId)}${accountQuery()}`);
}

export function saveLead(
  peerId: string,
  patch: {
    stage?: string;
    tags?: string[];
    optOut?: boolean;
    profile?: Record<string, string | null>;
  },
): Promise<{ lead: Partial<ReaLead> }> {
  return reaFetch(`/api/rea/fan?${peerQuery(peerId)}${accountQuery()}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function sendMessage(
  peerId: string,
  input: { body?: string; mediaId?: string },
): Promise<ReaResult> {
  return reaFetch('/api/rea/panel/message', {
    method: 'POST',
    body: JSON.stringify({ peerId, ...input, ...accountBody(), idempotencyKey: crypto.randomUUID() }),
  });
}

export function sendPpv(
  peerId: string,
  input: {
    mediaId: string;
    priceCents: number;
    currency: string;
    paymentMethodId?: string;
    paymentData?: string;
    paymentInstructions?: string;
    ctaText?: string;
    productName?: string;
    unlockButtonText?: string;
    noPayment?: boolean;
  },
): Promise<{ offerId: string; priceLabel: string }> {
  return reaFetch('/api/rea/panel/ppv', {
    method: 'POST',
    body: JSON.stringify({ peerId, ...input, ...accountBody() }),
  });
}

export function markLeadPaid(peerId: string): Promise<{
  delivered?: number;
  deliveryError?: string;
}> {
  return reaFetch('/api/rea/panel/paid', {
    method: 'POST',
    body: JSON.stringify({ peerId, ...accountBody() }),
  });
}

export function loadAgentPanel(peerId: string): Promise<ReaAgentPanel> {
  return reaFetch(`/api/rea/panel/agent?${peerQuery(peerId)}${accountQuery()}`);
}

export function saveAgentConfig(input: {
  agentId?: string;
  patch?: ReaAgentPatch;
  aiReplyDelaySeconds?: number;
}): Promise<{ agent: ReaAgentView | null; aiReplyDelaySeconds: number }> {
  return reaFetch('/api/rea/panel/agent', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function sendPpvUpload(peerId: string, form: FormData): Promise<{ offerId: string; priceLabel: string }> {
  form.set('peerId', peerId);
  const accountUserId = currentAccountUserId();
  if (accountUserId) form.set('accountUserId', accountUserId);
  return reaFetch('/api/rea/panel/ppv-upload', { method: 'POST', body: form }, 120_000);
}

export function sendPaymentLink(
  peerId: string,
  input: { itemId?: string; bundleId?: string; note?: string },
): Promise<ReaResult> {
  return reaFetch('/api/rea/panel/link', {
    method: 'POST',
    body: JSON.stringify({ peerId, ...input, ...accountBody(), idempotencyKey: crypto.randomUUID() }),
  });
}

export function setMode(
  peerId: string,
  mode: 'human' | 'ai',
): Promise<{ conversation: { mode: 'ai' | 'human'; status: string; assignedName: string | null } }> {
  return reaFetch('/api/rea/takeover', {
    method: 'POST',
    body: JSON.stringify({ peerId, mode, ...accountBody() }),
  });
}

export type ReaAccountProfile = {
  userId: string;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  /** Foto real do perfil da conta (data:image/...;base64), para a aba Inboxes. */
  photo?: string | null;
};

export function registerAccount(profile: ReaAccountProfile): Promise<{
  account: { id: string; label: string; phoneNumber: string | null; status: string; created: boolean };
}> {
  return reaFetch('/api/rea/account', {
    method: 'POST',
    body: JSON.stringify(profile),
  });
}

/** Reporta ao CRM a foto real do canal/grupo aberto e, quando a conta aberta é
 * a DONA/editora, o id da conta dona (para o "Abrir" cair na conta certa). */
export function reportChat(input: {
  chatId: string;
  photo?: string | null;
  creatorUserId?: string | null;
}): Promise<{ chat: { id: string; ownerAccountId: string | null } }> {
  return reaFetch('/api/rea/chat/report', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Sobe um arquivo do PC para a biblioteca e já o enfileira na conversa. */
export function uploadChatMedia(
  peerId: string,
  file: File,
  caption?: string,
): Promise<{ media: { id: string; title: string; type: string }; message: unknown }> {
  const form = new FormData();
  form.set('peerId', peerId);
  form.set('file', file);
  const accountUserId = currentAccountUserId();
  if (accountUserId) form.set('accountUserId', accountUserId);
  if (caption?.trim()) form.set('caption', caption.trim());
  return reaFetch('/api/rea/panel/upload', { method: 'POST', body: form }, 120_000);
}

export function addContactMemory(peerId: string, content: string): Promise<unknown> {
  return reaFetch('/api/rea/panel/memory', {
    method: 'POST',
    body: JSON.stringify({ peerId, content, ...accountBody() }),
  });
}

export function deleteContactMemory(peerId: string, memoryId: string): Promise<unknown> {
  return reaFetch('/api/rea/panel/memory', {
    method: 'DELETE',
    body: JSON.stringify({ peerId, memoryId, ...accountBody() }),
  });
}

export type ReaOutboxMediaPayload = {
  kind: 'image' | 'animation' | 'video' | 'audio' | 'document';
  fileName: string;
  mimeType: string;
  title?: string | null;
  albumKey?: string | null;
  albumIndex?: number | null;
  albumCount?: number | null;
  deleteProviderMessageIds?: string[];
};

export type ReaOutboxItem = {
  id: string;
  peerId: string;
  body: string | null;
  media: ReaOutboxMediaPayload | null;
  replyToProviderId: string | null;
  createdAt: string;
  attempts: number;
};

export type ReaOutboxAck = {
  id: string;
  status: 'sent' | 'failed';
  providerMessageId?: string | null;
  error?: string | null;
};

/** Pede ao CRM as mensagens que esta conta deve entregar pelo Telegram Web. */
export async function claimOutbox(limit = 10): Promise<{ accountId: string; items: ReaOutboxItem[] }> {
  const accountUserId = currentAccountUserId();
  if (!accountUserId) return { accountId: '', items: [] };
  return reaFetch(
    '/api/rea/telegram/outbox',
    { method: 'POST', body: JSON.stringify({ accountUserId, limit }) },
    15_000,
  );
}

export function ackOutbox(results: ReaOutboxAck[]): Promise<{ ok: boolean }> {
  const accountUserId = currentAccountUserId();
  return reaFetch('/api/rea/telegram/ack', {
    method: 'POST',
    body: JSON.stringify({ accountUserId, results }),
  });
}

/** Baixa do CRM a mídia de uma mensagem da fila (bytes da foto/vídeo). */
export async function fetchOutboxMedia(messageId: string): Promise<Blob> {
  const accountUserId = currentAccountUserId();
  const response = await reaFetchResponse(
    `/api/rea/telegram/media/${encodeURIComponent(messageId)}?accountUserId=${encodeURIComponent(accountUserId ?? '')}`,
    undefined,
    60_000,
  );
  if (!response.ok) throw new Error(`Mídia indisponível (${response.status})`);
  return response.blob();
}

export type ReaTelegramEvent = {
  direction: 'in' | 'out';
  providerMessageId: string;
  peerId: string;
  text?: string | null;
  mediaKind?: string | null;
  mediaFileName?: string | null;
  mediaMimeType?: string | null;
  replyToProviderId?: string | null;
  senderName?: string | null;
  senderUsername?: string | null;
  sentAt?: string | null;
};

/** Avisa o CRM do que chegou/saiu no Telegram; a IA responde pelo mesmo canal. */
export function ingestTelegram(messages: ReaTelegramEvent[]): Promise<unknown> {
  const accountUserId = currentAccountUserId();
  return reaFetch('/api/rea/telegram/ingest', {
    method: 'POST',
    body: JSON.stringify({ accountUserId, messages }),
  });
}

export type ReaLiveConfig = {
  id: string;
  name: string;
  mediaId: string;
  mediaTitle: string;
  mediaFileName: string;
  mediaSizeBytes: number;
  waitingSeconds: number;
  waitingMessage: string | null;
  chatWaitingEnabled: boolean;
  blurEnabled: boolean;
  blurIntensity: number;
  loopEnabled: boolean;
  autoStopEnabled: boolean;
  maxDurationSec: number;
  lastUsedAt: string | null;
};

export type ReaLiveChannel = {
  id: string;
  kind?: 'channel' | 'group' | string | null;
  title: string;
  username: string | null;
  chatId: string | null;
};

/** Vídeo da biblioteca do CRM disponível para a transmissão. */
export type ReaLiveVideo = {
  id: string;
  title: string;
  fileName: string;
  sizeBytes: number;
};

export type ReaLiveBroadcast = {
  id: string;
  accountId: string;
  chatRowId: string;
  title: string;
  status: 'starting' | 'live' | 'stopping' | 'ended' | 'failed';
  startedAt: string;
  endedAt: string | null;
  error: string | null;
  warning: string | null;
  configId: string | null;
  waitingSeconds: number;
  loopEnabled: boolean;
  autoStopEnabled: boolean;
  maxDurationSec: number;
  fps: number | null;
  bitrateKbps: number | null;
  frameCount: number | null;
  positionSeconds: number | null;
  mediaWidth: number | null;
  mediaHeight: number | null;
  mediaDurationSeconds: number | null;
  restarts: number;
};

export type ReaLivePanel = {
  account: {
    id: string;
    label: string;
    status: string;
    hasSession: boolean;
    connected: boolean;
  } | null;
  accountWarning: string | null;
  configs: ReaLiveConfig[];
  videos: ReaLiveVideo[];
  channels: ReaLiveChannel[];
  worker: { ok: boolean; configured: boolean; error: string | null };
  broadcasts: ReaLiveBroadcast[];
};

/** Configurações salvas, canais e live da conta Telegram aberta nesta aba. */
export function loadLivePanel(): Promise<ReaLivePanel> {
  return reaFetch(`/api/rea/panel/live?accountUserId=${encodeURIComponent(currentAccountUserId() ?? '')}`);
}

/** URL do vídeo salvo para usar como câmera virtual na chamada DM. */
export async function reaMediaUrl(mediaId: string): Promise<string> {
  const current = await ensureReaSession();
  if (!current) throw new Error('Abra esta página pelo botão Telegram no Nexo');
  return `${CRM_URL}/api/rea/panel/media/${encodeURIComponent(mediaId)}?token=${encodeURIComponent(current.token)}`;
}

/** Inicia a live com a configuração salva e o vídeo escolhido no canal. */
export function startReaBroadcast(input: {
  configId: string;
  chatRowId: string;
  mediaId?: string;
}): Promise<{ broadcast: ReaLiveBroadcast }> {
  return reaFetch(
    '/api/rea/panel/live',
    { method: 'POST', body: JSON.stringify({ ...input, ...accountBody() }) },
    600_000,
  );
}

/** Encerra a transmissão em andamento. */
export function stopReaBroadcast(broadcastId: string): Promise<{ broadcast: ReaLiveBroadcast }> {
  return reaFetch('/api/rea/panel/live', {
    method: 'DELETE',
    body: JSON.stringify({ broadcastId }),
  });
}
