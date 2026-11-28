/**
 * Ponte do painel Nexo com o CRM, dentro do cliente Telegram.
 * - Ticket vem por `?rea=` (2 min) e é trocado por um token de sessão.
 * - O token não dá acesso ao Telegram: a sessão MTProto continua só no navegador.
 */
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

async function reaFetch<T>(path: string, init?: RequestInit, timeoutMs = 30_000): Promise<T> {
  const current = await ensureReaSession();
  if (!current) throw new Error('Abra esta página pelo botão Telegram no Nexo');
  const isForm = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  // Sem prazo, um CRM que aceita a conexão e não responde deixa o botão em
  // "Enviando…" para sempre; o abort devolve o controle com a causa.
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${CRM_URL}${path}`, {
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

function peerQuery(peerId: string): string {
  return `peerId=${encodeURIComponent(peerId)}`;
}

export function loadFan(peerId: string): Promise<ReaFan> {
  return reaFetch(`/api/rea/fan?${peerQuery(peerId)}`);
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
  return reaFetch(`/api/rea/fan?${peerQuery(peerId)}`, {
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
    body: JSON.stringify({ peerId, ...input, idempotencyKey: crypto.randomUUID() }),
  });
}

export function sendPpv(
  peerId: string,
  input: {
    mediaId: string;
    priceCents: number;
    currency: string;
    paymentMethodId?: string;
    ctaText?: string;
    productName?: string;
    unlockButtonText?: string;
    noPayment?: boolean;
  },
): Promise<{ offerId: string; priceLabel: string }> {
  return reaFetch('/api/rea/panel/ppv', {
    method: 'POST',
    body: JSON.stringify({ peerId, ...input }),
  });
}

export function markLeadPaid(peerId: string): Promise<{
  delivered?: number;
  deliveryError?: string;
}> {
  return reaFetch('/api/rea/panel/paid', {
    method: 'POST',
    body: JSON.stringify({ peerId }),
  });
}

export function loadAgentPanel(peerId: string): Promise<ReaAgentPanel> {
  return reaFetch(`/api/rea/panel/agent?${peerQuery(peerId)}`);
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
  return reaFetch('/api/rea/panel/ppv-upload', { method: 'POST', body: form }, 120_000);
}

export function sendPaymentLink(
  peerId: string,
  input: { itemId?: string; bundleId?: string; note?: string },
): Promise<ReaResult> {
  return reaFetch('/api/rea/panel/link', {
    method: 'POST',
    body: JSON.stringify({ peerId, ...input, idempotencyKey: crypto.randomUUID() }),
  });
}

export function setMode(
  peerId: string,
  mode: 'human' | 'ai',
): Promise<{ conversation: { mode: 'ai' | 'human'; status: string; assignedName: string | null } }> {
  return reaFetch('/api/rea/takeover', {
    method: 'POST',
    body: JSON.stringify({ peerId, mode }),
  });
}

export type ReaAccountProfile = {
  userId: string;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
};

export function registerAccount(profile: ReaAccountProfile): Promise<{
  account: { id: string; label: string; phoneNumber: string | null; status: string; created: boolean };
}> {
  return reaFetch('/api/rea/account', {
    method: 'POST',
    body: JSON.stringify(profile),
  });
}
