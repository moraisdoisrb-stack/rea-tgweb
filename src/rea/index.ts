import appImManager from '@lib/appImManager';
import { exchangeTicket } from './bridge';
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

async function boot(): Promise<void> {
  const ticket = new URL(window.location.href).searchParams.get('rea');
  if (ticket) {
    const session = await exchangeTicket(ticket);
    stripTicketParam();
    if (!session) console.warn('[rea] ticket de sessão inválido ou expirado');
  }

  mountPanel();
  void followPeer(currentPeerId());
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
