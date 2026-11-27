import appImManager from '@lib/appImManager';
import { exchangeTicket } from './bridge';
import { mountPanel, setPeer } from './panel';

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

async function boot(): Promise<void> {
  const ticket = new URL(window.location.href).searchParams.get('rea');
  if (ticket) {
    const session = await exchangeTicket(ticket);
    stripTicketParam();
    if (!session) console.warn('[rea] ticket de sessão inválido ou expirado');
  }

  mountPanel();
  setPeer(currentPeerId());
  appImManager.addEventListener('peer_changed', (chat) => {
    const peerId = chat?.peerId;
    setPeer(peerId && peerId.isUser() ? String(peerId.toUserId()) : null);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void boot(), { once: true });
} else {
  void boot();
}
