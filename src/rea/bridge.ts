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
  conversation: {
    id: string;
    mode: 'ai' | 'human';
    status: string;
    paymentStatus: 'pending' | 'paid' | null;
    followUpState: 'ACTIVE' | 'PAUSED_COLD';
    summary: string | null;
    lastMessageAt: string | null;
    lastAiMessageAt: string | null;
    assignedName: string | null;
  } | null;
  notes: { id: string; body: string; createdAt: string; author: string }[];
  orders: {
    id: string;
    status: string;
    amountCents: number;
    currency: string;
    productName: string | null;
    createdAt: string;
    paidAt: string | null;
  }[];
  paidUsdCents: number;
};

const STORAGE_KEY = 'rea.session';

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

async function reaFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const current = getSession();
  if (!current) throw new Error('Abra esta página pelo botão Telegram no Nexo');
  const response = await fetch(`${CRM_URL}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...init?.headers,
      authorization: `Bearer ${current.token}`,
    },
    credentials: 'omit',
  });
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

export function loadLead(peerId: string): Promise<{ lead: ReaLead | null }> {
  return reaFetch(`/api/rea/lead?peerId=${encodeURIComponent(peerId)}`);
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
