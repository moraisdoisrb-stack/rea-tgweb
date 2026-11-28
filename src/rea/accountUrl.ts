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
 * O caminho fica; slug desconhecido neste navegador volta para a raiz (login).
 *
 * A conta é fixada aqui também (`setCurrentAccount`): o proxy do app lê a conta
 * da URL durante a sua própria inicialização, que acontece antes deste módulo
 * (o fork importa o appImManager primeiro). Sem esta fixação o cache ficava na
 * conta 1 e toda aba `/@slug` abria ela — as abas de contas diferentes caíam
 * todas na mesma conta.
 */
export function applyAccountPathToBoot(): void {
  const slug = currentPathSlug();
  if (!slug) return;
  const url = new URL(window.location.href);
  const entry = readMap()[slug];
  const slot = entry?.slot ?? 1;
  setCurrentAccount(slot);
  // O estado da aba (usado pelo worker e pelas outras abas) já foi montado com
  // a conta 1 antes deste módulo: corrige aqui para não anunciar conta errada.
  apiManagerProxy.getTabState().accountNumber = slot;
  if (!entry) {
    url.pathname = '/';
  } else if (entry.slot === 1) {
    url.searchParams.delete(CURRENT_ACCOUNT_QUERY_PARAM);
  } else {
    url.searchParams.set(CURRENT_ACCOUNT_QUERY_PARAM, String(entry.slot));
  }
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

/** Refixa a URL visível em /@username (tira o ?account=N transitório do boot). */
export function settleUrl(slug: string): void {
  const url = new URL(window.location.href);
  if (url.pathname === `/@${slug}` && !url.searchParams.has(CURRENT_ACCOUNT_QUERY_PARAM)) return;
  window.history.replaceState(null, '', `/@${slug}${url.hash}`);
}
