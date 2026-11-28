import apiManagerProxy from '@lib/apiManagerProxy';
import { CURRENT_ACCOUNT_QUERY_PARAM, MAX_ACCOUNTS } from '@lib/accounts/constants';
import { setCurrentAccount } from '@lib/accounts/getCurrentAccount';
import type { ActiveAccountNumber } from '@lib/accounts/types';

/**
 * Cada conta logada neste navegador ganha uma URL fixa `/@username`.
 * O tweb escolhe a conta pela query `?account=N`; esta camada traduz
 * `/@username` na query antes de o app resolver a conta e refixa a URL
 * visível depois que a conta ativa está pronta — a URL nunca fica trocando.
 */
const STORAGE_KEY = 'nexo.account-urls.v1';

type SlugEntry = { userId: string; slot: ActiveAccountNumber };
type SlugMap = Record<string, SlugEntry>;

const SLUG_PATH = /^\/@([A-Za-z0-9_]{3,64})\/?$/;

function readMap(): SlugMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<SlugEntry>>;
    const map: SlugMap = {};
    for (const [slug, entry] of Object.entries(parsed || {})) {
      if (typeof entry?.userId !== 'string') continue;
      const slot = Number(entry.slot);
      if (slot >= 1 && slot <= MAX_ACCOUNTS) map[slug] = { userId: entry.userId, slot: slot as ActiveAccountNumber };
    }
    return map;
  } catch {
    return {};
  }
}

function writeMap(map: SlugMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // sem persistência a URL por conta só vale para esta aba
  }
}

/** Username da conta, ou `id<userId>` quando a conta não tem @username. */
export function slugFor(username: string | null | undefined, userId: string): string {
  const clean = username?.trim().replace(/^@/, '').toLowerCase();
  if (clean && /^[a-z0-9_]{3,32}$/.test(clean)) return clean;
  return `id${userId}`;
}

export function currentPathSlug(): string | null {
  const match = SLUG_PATH.exec(window.location.pathname);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Slot onde `userId` está logado, lido direto dos slots do navegador
 * (`localStorage.accountN.userId`). É a fonte de verdade do endereço da
 * conta: o mapa slug→slot pode estar velho (conta conectada em outra versão
 * da página), mas o slot onde a sessão vive não.
 */
function slotOfUserId(userId: string): ActiveAccountNumber | null {
  for (let slot = 1; slot <= MAX_ACCOUNTS; slot++) {
    try {
      const raw = localStorage.getItem(`account${slot}`);
      if (!raw) continue;
      const data = JSON.parse(raw) as { userId?: string | number };
      if (data?.userId !== undefined && String(data.userId) === userId) {
        return slot as ActiveAccountNumber;
      }
    } catch {
      // valor ilegível neste slot: tenta o próximo
    }
  }
  return null;
}

export function recordSlug(slug: string, slot: ActiveAccountNumber, userId: string): void {
  const map = readMap();
  let changed = false;
  for (const [key, entry] of Object.entries(map)) {
    if (entry.userId === userId && key !== slug) {
      delete map[key];
      changed = true;
    }
  }
  const prev = map[slug];
  if (!prev || prev.userId !== userId || prev.slot !== slot) {
    map[slug] = { userId, slot };
    changed = true;
  }
  if (changed) writeMap(map);
}

/**
 * Roda no import (antes do boot do app): `/@username` vira a query de conta.
 * O caminho fica; slug desconhecido e sem `?au` volta para a raiz (login).
 *
 * A conta é resolvida pelo **userId** (`?au=`, que o CRM manda, ou o userId
 * guardado no mapa) consultando os slots do navegador (`localStorage.accountN`)
 * — nunca pelo slot que o mapa dizia: o mapa pode estar velho (conta conectada
 * antes dos slots mudarem de lugar) e era isso que fazia duas abas de contas
 * diferentes abrirem a mesma conta. `?au` sem sessão neste navegador cai na
 * raiz (login) em vez de abrir a conta errada.
 *
 * A conta é fixada aqui também (`setCurrentAccount`): o proxy do app lê a
 * conta na sua própria inicialização, que acontece antes deste módulo (o fork
 * importa o appImManager primeiro). Sem esta fixação o cache ficava na conta 1.
 */
export function applyAccountPathToBoot(): void {
  const url = new URL(window.location.href);
  const slug = currentPathSlug();
  const requestedUserId = url.searchParams.get('au') || '';
  if (!slug) {
    // A raiz não abre conta: um `au` solto não tem para onde ir.
    if (requestedUserId) {
      url.searchParams.delete('au');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    return;
  }

  const entry = readMap()[slug];
  const userId = requestedUserId || entry?.userId || '';
  const resolved = userId ? slotOfUserId(userId) : null;
  // Pedido explícito do CRM (au) e a conta não está logada aqui: raiz = login.
  // Sem pedido, o slot do mapa ainda serve de palpite se a varredura local
  // não enxergar os slots (storage cifrado com senha).
  const slot = resolved ?? (requestedUserId ? null : entry?.slot ?? null);

  if (slot === null) {
    url.pathname = '/';
    url.searchParams.delete(CURRENT_ACCOUNT_QUERY_PARAM);
    url.searchParams.delete('au');
    setCurrentAccount(1);
    apiManagerProxy.getTabState().accountNumber = 1;
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    return;
  }

  if (resolved) recordSlug(slug, resolved, userId);

  if (slot === 1) url.searchParams.delete(CURRENT_ACCOUNT_QUERY_PARAM);
  else url.searchParams.set(CURRENT_ACCOUNT_QUERY_PARAM, String(slot));
  // O `au` já foi consumido: a URL fica limpa (o CRM reenvia no próximo Open).
  url.searchParams.delete('au');

  setCurrentAccount(slot);
  // O estado da aba (usado pelo worker e pelas outras abas) já foi montado com
  // a conta 1 antes deste módulo: corrige aqui para não anunciar conta errada.
  apiManagerProxy.getTabState().accountNumber = slot;
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

/** Refixa a URL visível em /@username (tira o ?account=N transitório do boot). */
export function settleUrl(slug: string): void {
  const url = new URL(window.location.href);
  if (url.pathname === `/@${slug}` && !url.searchParams.has(CURRENT_ACCOUNT_QUERY_PARAM)) return;
  window.history.replaceState(null, '', `/@${slug}${url.hash}`);
}
