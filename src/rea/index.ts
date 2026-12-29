import appImManager from '@lib/appImManager';
import { MOUNT_CLASS_TO } from '@config/debug';
import { getCurrentAccount } from '@lib/accounts/getCurrentAccount';
import rootScope from '@lib/rootScope';
import sessionStorage from '@lib/sessionStorage';
import {
  JUST_CONNECTED_KEY,
  JUST_CONNECTED_SLOT_KEY,
  applyAccountPathToBoot,
  currentPathSlug,
  recordSlug,
  settleUrl,
  slugFor,
} from './accountUrl';
import { ensureReaSession, exchangeTicket, registerAccount, reportChat, setConnectKey } from './bridge';
import { startReaDelivery } from './delivery';
import { mountPanel, setPeer, setAccountLabel, type ReaPeerInfo } from './panel';
import readBlobAs from '@helpers/blob/readBlobAs';

// Antes do boot do app: /@username vira a conta certa (?account=N).
applyAccountPathToBoot();

type AccountIdentity = {
  firstName: string;
  lastName: string | null;
  username: string | null;
  phone: string | null;
};

type PeerTarget = { id: string; isUser: boolean };

/**
 * O painel também vive em grupos e canais: lá ele oferece chamada/live nativas
 * do Telegram, que não dependem de lead nem da sessão do motor do CRM.
 */
function peerTarget(peerId: PeerId | null | undefined): PeerTarget | null {
  if (!peerId) return null;
  return peerId.isUser()
    ? { id: String(peerId.toUserId()), isUser: true }
    : { id: String(peerId.toChatId()), isUser: false };
}

function currentPeer(): PeerTarget | null {
  return peerTarget(appImManager.chat?.peerId);
}

function blobToBase64(blob: Blob): Promise<string | null> {
  return readBlobAs(blob, 'readAsDataURL').then((url: string | null) =>
    typeof url === 'string' ? url : null,
  );
}

/** Baixa a foto real do peer (usuário ou chat/grupo) e devolve a base64. */
async function peerPhotoBase64(peerId: number): Promise<string | null> {
  try {
    const managers = appImManager.managers;
    const photo = await managers.appPeersManager.getPeerPhoto(peerId);
    if (!photo) return null;
    const blob = await managers.appAvatarsManager.downloadAvatar(peerId, photo, 'photo_small');
    if (!blob) return null;
    return await blobToBase64(blob);
  } catch {
    return null;
  }
}

function stripTicketParam(): void {
  const url = new URL(window.location.href);
  if (
    !url.searchParams.has('rea') &&
    !url.searchParams.has('reaAdd') &&
    !url.searchParams.has('conn') &&
    !url.searchParams.has('au')
  ) {
    return;
  }
  url.searchParams.delete('rea');
  url.searchParams.delete('reaAdd');
  url.searchParams.delete('conn');
  url.searchParams.delete('au');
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

async function loadChatInfo(chatId: string): Promise<ReaPeerInfo | null> {
  try {
    const numericChatId = Number(chatId);
    if (!Number.isFinite(numericChatId)) return null;
    const managers = appImManager.managers;
    const chat = (await managers.appChatsManager.getChat(numericChatId)) as
      | { title?: string; username?: string; photo?: unknown; pFlags?: { creator?: boolean } }
      | undefined;
    if (!chat) return null;

    let photoUrl: string | null = null;
    try {
      const photo = await managers.appPeersManager.getPeerPhoto(numericChatId);
      if (photo) {
        const blob = await managers.appAvatarsManager.downloadAvatar(numericChatId, photo, 'photo_small');
        if (blob) photoUrl = URL.createObjectURL(blob);
      }
    } catch {
      photoUrl = null;
    }

    return {
      name: chat.title || 'Chat do Telegram',
      username: chat.username ?? null,
      photoUrl,
    };
  } catch {
    return null;
  }
}

async function followPeer(peer: PeerTarget | null): Promise<void> {
  setPeer(peer?.id ?? null, undefined, peer?.isUser ?? null);
  if (!peer) return;
  const info = peer.isUser ? await loadPeerInfo(peer.id) : await loadChatInfo(peer.id);
  if (info && currentPeer()?.id === peer.id) setPeer(peer.id, info, peer.isUser);
  // Reporta ao CRM a foto real do canal/grupo e, quando a conta aberta é a
  // DONA/editora, o id da conta dona — alimenta a aba Inboxes e o "Abrir".
  if (!peer.isUser && currentPeer()?.id === peer.id) {
    const numericChatId = Number(peer.id);
    if (Number.isFinite(numericChatId)) {
      const photo = await peerPhotoBase64(numericChatId).catch((): null => null);
      const chat = (await appImManager.managers.appChatsManager.getChat(numericChatId).catch(
        (): undefined => undefined,
      )) as
        | { pFlags?: { creator?: boolean } }
        | undefined;
      const creatorUserId = chat?.pFlags?.creator
        ? String(appImManager.myId.toUserId())
        : null;
      if (photo || creatorUserId) {
        void reportChat({ chatId: String(numericChatId), photo, creatorUserId }).catch((cause) =>
          console.warn('[rea] foto/dona do chat não reportada ao CRM', cause),
        );
      }
    }
  }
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

/** Título da aba e identificação no painel, para diferenciar abas de contas diferentes. */
let chromeKey = '';
function applyAccountChrome(slug: string, identity: AccountIdentity): void {
  const label = identity.username ? `@${identity.username}` : identity.firstName || slug;
  if (chromeKey === label) return;
  chromeKey = label;
  document.title = `${label} · Nexo`;
  setAccountLabel(label);
}

async function refreshChrome(): Promise<void> {
  const myId = appImManager.myId;
  if (!myId) return;
  const identity = await readAccount(myId);
  if (!identity) return;
  applyAccountChrome(slugFor(identity.username, String(myId)), identity);
}

/** A primeira conta do app nem sempre tem sessão do CRM: o título fixa sozinho. */
function watchTabTitle(): void {
  let attempts = 0;
  const timer = window.setInterval(() => {
    attempts++;
    void refreshChrome();
    if (chromeKey || attempts >= 60) window.clearInterval(timer);
  }, 1000);
  rootScope.addEventListener('account_switched', () => void refreshChrome());
}

/** Registra no CRM a conta atualmente ativa; cobre login e troca de conta. */
async function tryRegisterAccount(): Promise<void> {
  if (!(await ensureReaSession())) return;
  const myId = appImManager.myId;
  if (!myId || registeredAccounts.has(String(myId))) return;
  try {
    const identity = await readAccount(myId);
    if (!identity) return;
    // Foto real do próprio perfil (base64), para a aba Inboxes do CRM.
    const photo = await peerPhotoBase64(Number(myId.toUserId())).catch((): null => null);
    await registerAccount({
      userId: String(myId),
      username: identity.username,
      firstName: identity.firstName || null,
      lastName: identity.lastName,
      phone: identity.phone,
      photo,
    });
    registeredAccounts.add(String(myId));
  } catch (cause) {
    console.warn('[rea] registro da conta no CRM falhou', cause);
  }
}

/** O QR de nova conta está (ou vai) abrir: a URL fica na raiz até ele sair sozinho. */
let connectRequested = false;
let connectOverlayMounted = false;
let connectWatchdog: number | undefined;
/**
 * A raiz é só a tela de QR (sem /@slug nem ?account): o laço periódico não fixa
 * a URL na conta ativa. Só uma conexão bem-sucedida leva a URL para /@conta-nova.
 */
let rootIsQrOnly = false;
/** Uma troca terminou com o QR na frente: a URL é fixada quando ele fechar. */
let settlePendingAfterAuth = false;

function authPagesOpen(): boolean {
  return !!document.getElementById('auth-pages');
}

function endConnectIntent(): void {
  connectRequested = false;
  connectOverlayMounted = false;
  window.clearTimeout(connectWatchdog);
  connectWatchdog = undefined;
}

/**
 * Fixa a URL da conta ativa em /@username e anota o mapa username→slot.
 * Roda no login, na troca de conta e periodicamente enquanto o app está aberto.
 * Não depende da sessão do CRM: a URL de cada conta tem de sobreviver a toda
 * recarga, tenha a aba sessão do CRM ou não. Com as telas de login abertas nada
 * é fixado: trocar a URL para /@conta-antiga ali fecharia o QR de conexão.
 */
async function settleActiveAccount(force = false): Promise<void> {
  if (authPagesOpen()) {
    connectOverlayMounted = true;
    return;
  }
  if (connectRequested) {
    // O QR ainda nem montou: não mexe na URL nem cancela a conexão.
    if (!connectOverlayMounted) return;
    // Montou e sumiu: o usuário fechou (X, Esc, voltar). A intenção termina aqui.
    endConnectIntent();
  }
  // Na raiz não há vínculo com conta: só a conexão concluída fixa /@username.
  if (rootIsQrOnly && !force) return;
  const myId = appImManager.myId;
  if (!myId) return;
  const accountNumber = getCurrentAccount();
  // * durante a troca o myId pode ser ainda o da conta que saiu: sem conferir o
  // * slot, a URL (e o mapa) fixaria o slug da conta errada
  const accountData = await sessionStorage.get(`account${accountNumber}`).catch((): undefined => undefined);
  if (accountData?.userId !== undefined && String(accountData.userId) !== String(myId)) return;
  try {
    const identity = await readAccount(myId);
    if (!identity) return;
    const slug = slugFor(identity.username, String(myId));
    applyAccountChrome(slug, identity);
    recordSlug(slug, accountNumber, String(myId));
    settleUrl(slug, accountNumber);
  } catch (cause) {
    console.warn('[rea] URL da conta não fixada', cause);
  }
}

function watchAccountRegistration(): void {
  void tryRegisterAccount().then(() => startReaDelivery());
  void settleActiveAccount();
  const timer = window.setInterval(() => {
    // * a URL da conta vale sem sessão do CRM; o registro decide sozinho
    void settleActiveAccount();
    void tryRegisterAccount().then(() => startReaDelivery());
  }, 3000);
  rootScope.addEventListener('account_switched', ({ to }) => {
    // Uma conta entrou nesta aba: a raiz deixou de ser só o QR. Anota o slot
    // antes de qualquer recarga e registra no CRM; a URL é fixada assim que as
    // telas de login saírem da frente (a conta nova ainda está subindo).
    rootIsQrOnly = false;
    if (connectRequested) {
      try {
        window.sessionStorage.setItem(JUST_CONNECTED_KEY, String(Date.now()));
        window.sessionStorage.setItem(JUST_CONNECTED_SLOT_KEY, String(to));
      } catch {
        // sem storage: o pior caso é o QR abrir de novo no recarregamento
      }
    }
    endConnectIntent();
    // * a URL fica pendente se a troca termina com o QR ainda na frente: tenta de
    // * novo assim que as telas de login fecharem
    if (authPagesOpen()) settlePendingAfterAuth = true;
    void (async () => {
      await tryRegisterAccount();
      await settleActiveAccount(true);
      await startReaDelivery();
    })();
  });
  const settleWhenAuthClosed = window.setInterval(() => {
    if (settlePendingAfterAuth && !authPagesOpen()) {
      window.clearInterval(settleWhenAuthClosed);
      settlePendingAfterAuth = false;
      void settleActiveAccount(true);
    }
  }, 500);
}

/** O navegador já tinha alguma conta Telegram logada antes desta página abrir. */
async function hadKnownAccounts(): Promise<boolean> {
  const count = await sessionStorage.get('number_of_accounts');
  if (Number(count) > 0) return true;
  const first = await sessionStorage.get('account1');
  return !!first?.userId;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Espera o app terminar de subir para o item nativo "Adicionar conta" existir. */
async function waitForSidebarAdd(): Promise<{ addAccount: () => Promise<void> } | null> {
  for (let attempt = 0; attempt < 90; attempt++) {
    const sidebar = MOUNT_CLASS_TO?.appSidebarLeft as
      | { addAccount?: () => Promise<void> }
      | undefined;
    if (appImManager.myId && typeof sidebar?.addAccount === 'function') {
      return sidebar as { addAccount: () => Promise<void> };
    }
    await sleep(500);
  }
  return null;
}

async function waitForAuthPages(ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (authPagesOpen()) return true;
    await sleep(150);
  }
  return authPagesOpen();
}

/**
 * Abre o QR de uma nova conta e insiste até ele aparecer: o item nativo
 * "Adicionar conta" pode voltar sem abrir (troca de conta em andamento), então
 * tentamos de novo. A URL não é fixada enquanto a intenção de conectar durar.
 */
async function openConnectFlow(): Promise<void> {
  connectRequested = true;
  connectOverlayMounted = false;
  window.clearTimeout(connectWatchdog);
  connectWatchdog = window.setTimeout(() => {
    if (!authPagesOpen()) endConnectIntent();
  }, 45_000);

  const sidebar = await waitForSidebarAdd();
  if (!sidebar) {
    console.warn('[rea] app não ficou pronto para abrir o login de nova conta');
    endConnectIntent();
    return;
  }

  for (let attempt = 0; attempt < 8 && connectRequested; attempt++) {
    if (authPagesOpen()) {
      connectOverlayMounted = true;
      return;
    }
    try {
      await sidebar.addAccount();
    } catch (cause) {
      console.warn('[rea] login de nova conta não abriu', cause);
    }
    if (await waitForAuthPages(3000)) {
      connectOverlayMounted = true;
      return;
    }
    await sleep(700);
  }

  console.warn('[rea] o QR de nova conta não abriu');
  endConnectIntent();
}

async function boot(): Promise<void> {
  const params = new URL(window.location.href).searchParams;
  const ticket = params.get('rea');
  const connectKey = params.get('conn');
  // Link de conexão do workspace: fica no navegador e registra as contas
  // conectadas aqui (inclusive num navegador que nunca fez login no CRM).
  if (connectKey) setConnectKey(connectKey);
  if (ticket) {
    const session = await exchangeTicket(ticket);
    stripTicketParam();
    if (!session) console.warn('[rea] ticket de sessão inválido ou expirado');
  } else {
    stripTicketParam();
  }
  if (!ticket && connectKey) void ensureReaSession();

  // A raiz é a página de login: com conta(s) já logada(s) ela abre o QR de um
  // novo slot sobre o app; num navegador vazio a própria página já mostra o
  // login. /@username e ?account=N são aberturas de uma conta existente.
  rootIsQrOnly = !currentPathSlug() && !params.get('account');
  let justConnected = false;
  try {
    const at = Number(window.sessionStorage.getItem(JUST_CONNECTED_KEY));
    if (at && Date.now() - at < 60_000) justConnected = true;
    window.sessionStorage.removeItem(JUST_CONNECTED_KEY);
    window.sessionStorage.removeItem(JUST_CONNECTED_SLOT_KEY);
  } catch {
    justConnected = false;
  }
  if (rootIsQrOnly && !justConnected && (await hadKnownAccounts())) {
    void openConnectFlow();
  }

  mountPanel();
  watchTabTitle();
  void followPeer(currentPeer());
  watchAccountRegistration();
  appImManager.addEventListener('peer_changed', (chat) => {
    void followPeer(peerTarget(chat?.peerId));
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void boot(), { once: true });
} else {
  void boot();
}
