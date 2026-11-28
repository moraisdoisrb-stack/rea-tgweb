import appImManager from '@lib/appImManager';
import { exchangeTicket, getSession, registerAccount } from './bridge';
import { mountPanel, setPeer, type ReaPeerInfo } from './panel';

function currentPeerId(): string | null {
  const chat = appImManager.chat;
  const peerId = chat?.peerId;
  if (!peerId || !peerId.isUser()) return null;
  return String(peerId.toUserId());
}

function stripTicketParam(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('rea')) return;
  url.searchParams.delete('rea');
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

/** Contas já registradas nesta sessão do navegador (o cliente suporta várias). */
const registeredAccounts = new Set<string>();

/** Registra no CRM a conta atualmente ativa; cobre login e troca de conta. */
async function tryRegisterAccount(): Promise<void> {
  if (!getSession()) return;
  const myId = appImManager.myId;
  if (!myId || registeredAccounts.has(String(myId))) return;
  try {
    const managers = appImManager.managers;
    const user = await managers.appPeersManager.getPeer(myId);
    if (!user || !('first_name' in user)) return;
    const username =
      ('username' in user ? user.username : null) ??
      (await managers.appPeersManager.getPeerUsername(myId)) ??
      null;
    const rawPhone = (user as { phone?: string }).phone ?? null;
    await registerAccount({
      userId: String(myId),
      username: username || null,
      firstName: user.first_name || null,
      lastName: user.last_name || null,
      phone: rawPhone ? (rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`) : null,
    });
    registeredAccounts.add(String(myId));
  } catch (cause) {
    console.warn('[rea] registro da conta no CRM falhou', cause);
  }
}

function watchAccountRegistration(): void {
  if (!getSession()) return;
  void tryRegisterAccount();
  const timer = window.setInterval(() => {
    if (!getSession()) {
      window.clearInterval(timer);
      return;
    }
    void tryRegisterAccount();
  }, 3000);
}

async function boot(): Promise<void> {
  const ticket = new URL(window.location.href).searchParams.get('rea');
  if (ticket) {
    const session = await exchangeTicket(ticket);
    stripTicketParam();
    if (!session) console.warn('[rea] ticket de sessão inválido ou expirado');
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
