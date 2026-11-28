import apiManagerProxy from '@lib/apiManagerProxy';
import { CURRENT_ACCOUNT_QUERY_PARAM, MAX_ACCOUNTS } from '@lib/accounts/constants';
import { setCurrentAccount } from '@lib/accounts/getCurrentAccount';
import { getValidatedAccount } from '@lib/accounts/getValidatedAccount';
import type { ActiveAccountNumber } from '@lib/accounts/types';

/**
 * Cada conta logada neste navegador ganha uma URL fixa `/@username`.
 * O tweb escolhe a conta pela query `?account=N`; esta camada traduz
 * `/@username` na query antes de o app resolver a conta e refixa a URL
 * visível depois que a conta ativa está pronta — a URL nunca fica trocando.
 *
 * A URL fixa mantém `?account=N` junto com o slug: o slot é o que sobrevive a
 * qualquer recarga, mesmo quando o mapa slug→conta se perdeu ou o slot não pôde
 * ser lido (ex.: armazenamento cifrado). O mapa e a varredura por userId só
 * decidem quando a URL ainda não conhece o slot (`/@slug` vindo do CRM).
 */
const STORAGE_KEY = 'nexo.account-urls.v1';
// * gravados na aba quando uma conexão termina: uma recarga da raiz logo depois
// * volta para a conta conectada em vez de reabrir o QR (ver index.ts)
export const JUST_CONNECTED_KEY = 'rea.just-connected';
export const JUST_CONNECTED_SLOT_KEY = 'rea.just-connected-slot';
const JUST_CONNECTED_TTL = 5 * 60_000;

type SlugEntry = { userId: string; slot: ActiveAccountNumber };
type SlugMap = Record<string, SlugEntry>;

const SLUG_PATH = /^\/@([A-Za-z0-9_]{3,64})\/?$/;
const ID_SLUG = /^id(\d{1,20})$/;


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

function userIdOfSlot(slot: number): string | null {
  try {
    const raw = localStorage.getItem(`account${slot}`);
    if (!raw) return null;
    const data = JSON.parse(raw) as { userId?: string | number };
    return data?.userId !== undefined ? String(data.userId) : null;
  } catch {
    return null;
  }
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

function slotFromParam(value: string | null): ActiveAccountNumber | null {
  if (!value) return null;
  const slot = Number(value);
  return slot >= 1 && slot <= MAX_ACCOUNTS ? (slot as ActiveAccountNumber) : null;
}

/**
 * A conexão recém-concluída anota o slot na aba (`rea.just-connected-slot`): se a
 * página recarregar antes do settle reescrever a URL, a raiz retoma essa conta
 * em vez de reabrir o QR de quem acabou de entrar.
 */
function resumeJustConnected(url: URL): void {
  if (url.searchParams.has(CURRENT_ACCOUNT_QUERY_PARAM)) return;
  let slot: ActiveAccountNumber | null = null;
  try {
    const at = Number(window.sessionStorage.getItem(JUST_CONNECTED_KEY));
    if (!at || Date.now() - at > JUST_CONNECTED_TTL) return;
    slot = slotFromParam(window.sessionStorage.getItem(JUST_CONNECTED_SLOT_KEY));
  } catch {
    return;
  }
  if (slot === null) return;

  url.searchParams.set(CURRENT_ACCOUNT_QUERY_PARAM, String(slot));
  setCurrentAccount(slot);
  apiManagerProxy.getTabState().accountNumber = slot;
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

/**
 * Roda no import (antes do boot do app): `/@username` vira a query de conta.
 * O caminho fica; conta não encontrada volta para a raiz (login).
 *
 * A conta é resolvida nesta ordem: `?au` do CRM → `id<userId>` do slug → o
 * userId do mapa, todos conferidos nos slots do navegador (`localStorage
 * .accountN`); depois o `?account=N` que a própria URL já carrega. O `?account`
 * por último é o que sobrevive a qualquer recarga: não depende do mapa nem da
 * leitura dos slots, que falha com armazenamento cifrado. Um `?au` explícito
 * que não existe neste navegador cai na raiz em vez de abrir a conta errada.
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
    // A raiz não abre conta por slug: um `au` solto não tem para onde ir.
    if (requestedUserId) {
      url.searchParams.delete('au');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    resumeJustConnected(url);
    return;
  }

  const entry = readMap()[slug];
  const urlSlot = slotFromParam(url.searchParams.get(CURRENT_ACCOUNT_QUERY_PARAM));

  let userId = requestedUserId;
  if (!userId) {
    const idSlug = ID_SLUG.exec(slug);
    if (idSlug) userId = idSlug[1];
  }
  let resolved = userId ? slotOfUserId(userId) : null;
  if (!resolved && entry?.userId) {
    userId = entry.userId;
    resolved = slotOfUserId(userId);
  }

  // A URL já conhece o slot: só um `au` explícito de outra conta a desmente.
  if (!resolved && urlSlot !== null && (!requestedUserId || userIdOfSlot(urlSlot) === requestedUserId)) {
    resolved = urlSlot;
  }

  // Palpite do mapa quando a varredura não enxerga os slots (storage cifrado):
  // então é a única pista que sobrou além da própria URL.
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

  // O mapa só recebe o que foi conferido num slot: slot adivinhado não vira mapa.
  if (userId && slotOfUserId(userId) === slot) recordSlug(slug, slot, userId);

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

/**
 * Fixa a URL visível em `/@username`, mantendo `?account=N` (N > 1): é o slot na
 * URL que garante que uma recarga abra a mesma conta, mesmo que o mapa slug→slot
 * se perca ou os slots não possam ser lidos (armazenamento cifrado com senha).
 */
export function settleUrl(slug: string, accountNumber: ActiveAccountNumber): void {
  const url = new URL(window.location.href);
  const slot = getValidatedAccount(accountNumber);
  const wanted = slot > 1 ? String(slot) : null;
  const pathname = `/@${slug}`;
  if (url.pathname === pathname && url.searchParams.get(CURRENT_ACCOUNT_QUERY_PARAM) === wanted) {
    return;
  }

  url.pathname = pathname;
  if (wanted) url.searchParams.set(CURRENT_ACCOUNT_QUERY_PARAM, wanted);
  else url.searchParams.delete(CURRENT_ACCOUNT_QUERY_PARAM);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}
