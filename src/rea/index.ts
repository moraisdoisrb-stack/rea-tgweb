import appImManager from '@lib/appImManager';
import { MOUNT_CLASS_TO } from '@config/debug';
import { getCurrentAccount } from '@lib/accounts/getCurrentAccount';
import rootScope from '@lib/rootScope';
import sessionStorage from '@lib/sessionStorage';
import {
  applyAccountPathToBoot,
  currentPathSlug,
  recordSlug,
  settleUrl,
  slugFor,
} from './accountUrl';
import { exchangeTicket, getSession, registerAccount } from './bridge';
import { mountPanel, setPeer, type ReaPeerInfo } from './panel';

// Antes do boot do app: /@username vira a conta certa (?account=N).
applyAccountPathToBoot();

type AccountIdentity = {
  firstName: string;
  lastName: string | null;
  username: string | null;
  phone: string | null;
};

function currentPeerId(): string | null {
  const chat = appImManager.chat;
  const peerId = chat?.peerId;
  if (!peerId || !peerId.isUser()) return null;
  return String(peerId.toUserId());
}

function stripTicketParam(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('rea') && !url.searchParams.has('reaAdd')) return;
  url.searchParams.delete('rea');
  url.searchParams.delete('reaAdd');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

async function loadPeerInfo(peerId: string): Promise<ReaPeerInfo | null> {
  try {
    const numericPeerId = Number(peerId);
    if (!Number.isFinite(numericPeerId)) return null;
    const managers = appImManager.managers;
    const user = await managers.appPeersManager.getPeer(numericPeerId);
    if (!user || !('first_name' in user)) return null;

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
    const username =
      ('username' in user ? user.username : null) ??
      (await managers.appPeersManager.getPeerUsername(numericPeerId)) ??
      null;

    let photoUrl: string | null = null;
    try {
      const photo = await managers.appPeersManager.getPeerPhoto(numericPeerId);
      if (photo) {
        const blob = await managers.appAvatarsManager.downloadAvatar(numericPeerId, photo, 'photo_small');
        if (blob) photoUrl = URL.createObjectURL(blob);
      }
    } catch {
      photoUrl = null;
    }

    return { name: name || 'Sem nome', username, photoUrl };
  } catch {
    return null;
  }
}

async function followPeer(peerId: string | null): Promise<void> {
  setPeer(peerId);
  if (!peerId) return;
  const info = await loadPeerInfo(peerId);
  if (info && currentPeerId() === peerId) setPeer(peerId, info);
}

async function readAccount(peerId: number | string): Promise<AccountIdentity | null> {
  const numericPeerId = Number(peerId);
  if (!Number.isFinite(numericPeerId)) return null;
  const managers = appImManager.managers;
  const user = await managers.appPeersManager.getPeer(numericPeerId);
  if (!user || !('first_name' in user)) return null;
  const username =
    ('username' in user ? user.username : null) ??
    (await managers.appPeersManager.getPeerUsername(numericPeerId)) ??
    null;
  const rawPhone = (user as { phone?: string }).phone ?? null;
  return {
    firstName: user.first_name || '',
    lastName: user.last_name ?? null,
    username: username || null,
    phone: rawPhone ? (rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`) : null,
  };
}

/** Contas já registradas nesta sessão do navegador (o cliente suporta várias). */
const registeredAccounts = new Set<string>();

/** Registra no CRM a conta atualmente ativa; cobre login e troca de conta. */
async function tryRegisterAccount(): Promise<void> {
  if (!getSession()) return;
  const myId = appImManager.myId;
  if (!myId || registeredAccounts.has(String(myId))) return;
  try {
    const identity = await readAccount(myId);
    if (!identity) return;
    await registerAccount({
      userId: String(myId),
      username: identity.username,
      firstName: identity.firstName || null,
      lastName: identity.lastName,
      phone: identity.phone,
    });
    registeredAccounts.add(String(myId));
  } catch (cause) {
    console.warn('[rea] registro da conta no CRM falhou', cause);
  }
}

/**
 * Fixa a URL da conta ativa em /@username e anota o mapa username→slot.
 * Roda no login, na troca de conta e periodicamente enquanto o app está aberto.
 * Com o QR de login aberto na raiz nada é fixado: a URL fica na raiz e o
 * overlay só fecha quando a conta nova de fato conecta (ou o usuário cancela).
 */
async function settleActiveAccount(): Promise<void> {
  if (!getSession()) return;
  if (openedLoginOverlay) {
    if (document.getElementById('auth-pages')) return;
    openedLoginOverlay = false;
  }
  const myId = appImManager.myId;
  if (!myId) return;
  try {
    const identity = await readAccount(myId);
    if (!identity) return;
    const slug = slugFor(identity.username, String(myId));
    recordSlug(slug, getCurrentAccount(), String(myId));
    settleUrl(slug);
  } catch (cause) {
    console.warn('[rea] URL da conta não fixada', cause);
  }
}

function watchAccountRegistration(): void {
  if (!getSession()) return;
  void tryRegisterAccount();
  void settleActiveAccount();
  const timer = window.setInterval(() => {
    if (!getSession()) {
      window.clearInterval(timer);
      return;
    }
    void settleActiveAccount();
    void tryRegisterAccount();
  }, 3000);
  rootScope.addEventListener('account_switched', () => {
    // a conta nova conectou: o overlay já cumpriu o papel, fixa a URL dela
    openedLoginOverlay = false;
    void settleActiveAccount();
  });
}

/** O navegador já tinha alguma conta Telegram logada antes desta página abrir. */
async function hadKnownAccounts(): Promise<boolean> {
  const count = await sessionStorage.get('number_of_accounts');
  if (Number(count) > 0) return true;
  const first = await sessionStorage.get('account1');
  return !!first?.userId;
}

/** Abre as telas de login (QR) de uma nova conta como o item nativo "Adicionar conta". */
async function openAddAccountFlow(): Promise<void> {
  for (let attempt = 0; attempt < 90; attempt++) {
    const sidebar = MOUNT_CLASS_TO?.appSidebarLeft as
      | { addAccount?: () => Promise<void> }
      | undefined;
    if (appImManager.myId && typeof sidebar?.addAccount === 'function') {
      try {
        await sidebar.addAccount();
      } catch (cause) {
        console.warn('[rea] login de nova conta não abriu', cause);
      }
      return;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 500));
  }
  console.warn('[rea] app não ficou pronto para abrir o login de nova conta');
}

/** A raiz abriu o QR de login: some quando a conta logada assume a URL /@username. */
let openedLoginOverlay = false;

async function boot(): Promise<void> {
  const params = new URL(window.location.href).searchParams;
  const ticket = params.get('rea');
  if (ticket) {
    const session = await exchangeTicket(ticket);
    stripTicketParam();
    if (!session) console.warn('[rea] ticket de sessão inválido ou expirado');
  } else {
    stripTicketParam();
  }

  // A raiz é a página de login: com conta(s) já logada(s) ela abre o QR de um
  // novo slot sobre o app; num navegador vazio a própria página já mostra o
  // login. /@username e ?account=N são aberturas de uma conta existente.
  if (!currentPathSlug() && !params.get('account') && (await hadKnownAccounts())) {
    openedLoginOverlay = true;
    void openAddAccountFlow();
  }

  mountPanel();
  void followPeer(currentPeerId());
  watchAccountRegistration();
  appImManager.addEventListener('peer_changed', (chat) => {
    const peerId = chat?.peerId;
    void followPeer(peerId && peerId.isUser() ? String(peerId.toUserId()) : null);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void boot(), { once: true });
} else {
  void boot();
}
