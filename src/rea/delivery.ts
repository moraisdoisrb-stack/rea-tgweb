/**
 * A ponte de entrega: a aba do Telegram Web é o "worker" do CRM.
 *
 * - A cada ciclo pede ao CRM as mensagens enfileiradas desta conta (IA, painel,
 *   PPV) e as envia pelo MTProto do próprio navegador; depois confirma o envio.
 * - Mensagens novas do lead vão para o CRM (pipeline da IA roda lá) e o que o
 *   operador digita no Telegram vira histórico no CRM.
 * - Sem a aba aberta nada sai: a fila fica guardada e escoa quando ela volta.
 */
import appImManager from '@lib/appImManager';
import rootScope from '@lib/rootScope';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {
  ackOutbox,
  claimOutbox,
  currentAccountUserId,
  ensureReaSession,
  fetchOutboxMedia,
  ingestTelegram,
  type ReaOutboxAck,
  type ReaOutboxItem,
  type ReaTelegramEvent,
} from './bridge';

const POLL_MS = 3000;
const SEND_MID_TIMEOUT_MS = 6000;
const MAX_BATCH = 10;

type MidWaiter = {
  account: string;
  peerId: string;
  resolve: (mid: number | null) => void;
  timer: number;
};

let started = false;
let activeAccount: string | null = null;
let pollTimer: number | undefined;
let polling = false;
let inboundQueue: ReaTelegramEvent[] = [];
let inboundTimer: number | undefined;
let inboundFlushing = false;
const waiters: MidWaiter[] = [];

function managers() {
  return appImManager.managers;
}

function peerIdOf(message: any): string | null {
  const peerId = message?.peerId ?? (message?.peer_id ? managers().appPeersManager.getPeerId(message.peer_id) : null);
  if (!peerId || !peerId.isUser()) return null;
  return String(peerId.toUserId());
}

function mediaKindOf(message: any): { kind: string; fileName?: string; mimeType?: string } | null {
  const media = message?.media;
  if (!media) return null;
  if (media._ === 'messageMediaPhoto') return { kind: 'photo' };
  if (media._ !== 'messageMediaDocument') return null;
  const doc = media.document;
  if (!doc || doc._ !== 'document') return null;
  const mimeType: string = doc.mime_type || 'application/octet-stream';
  const attributes: any[] = Array.isArray(doc.attributes) ? doc.attributes : [];
  const fileName = attributes.find((attr) => attr._ === 'documentAttributeFilename')?.file_name as
    | string
    | undefined;
  const isSticker = attributes.some((attr) => attr._ === 'documentAttributeSticker');
  const isVideo = attributes.some((attr) => attr._ === 'documentAttributeVideo');
  const isAudio = attributes.some((attr) => attr._ === 'documentAttributeAudio');
  const isVoice = attributes.some(
    (attr) => attr._ === 'documentAttributeAudio' && attr.pFlags?.voice,
  );
  let kind = 'document';
  if (isSticker) kind = 'sticker';
  else if (mimeType.startsWith('image/')) kind = 'photo';
  else if (isVoice) kind = 'voice';
  else if (isVideo || mimeType.startsWith('video/')) kind = 'video';
  else if (isAudio || mimeType.startsWith('audio/')) kind = 'audio';
  return { kind, fileName, mimeType };
}

function eventOfMessage(message: any): ReaTelegramEvent | null {
  const peerId = peerIdOf(message);
  if (!peerId || message?._ !== 'message') return null;
  const media = mediaKindOf(message);
  let senderName: string | null = null;
  let senderUsername: string | null = null;
  if (!message.pFlags?.out) {
    const user = (managers().appPeersManager as any).getPeer(
      (managers().appPeersManager as any).getPeerId(message.peer_id),
    ) as any;
    if (user && 'first_name' in user) {
      senderName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null;
      senderUsername = user.username ?? null;
    }
  }
  return {
    direction: message.pFlags?.out ? 'out' : 'in',
    providerMessageId: String(message.mid ?? message.id ?? ''),
    peerId,
    text: typeof message.message === 'string' ? message.message || null : null,
    mediaKind: media?.kind ?? null,
    mediaFileName: media?.fileName ?? null,
    mediaMimeType: media?.mimeType ?? null,
    replyToProviderId: message.reply_to?.reply_to_msg_id
      ? String(message.reply_to.reply_to_msg_id)
      : null,
    senderName,
    senderUsername,
    sentAt: message.date ? new Date(message.date * 1000).toISOString() : null,
  };
}

function enqueueInbound(event: ReaTelegramEvent | null): void {
  if (!event || !event.providerMessageId) return;
  inboundQueue.push(event);
  if (inboundTimer !== undefined) return;
  inboundTimer = window.setTimeout(() => {
    inboundTimer = undefined;
    void flushInbound();
  }, 700);
}

async function flushInbound(): Promise<void> {
  if (inboundFlushing || !inboundQueue.length) return;
  if (!activeAccount || !(await ensureReaSession())) return;
  inboundFlushing = true;
  const batch = inboundQueue.splice(0, 20);
  try {
    await ingestTelegram(batch);
  } catch (cause) {
    // Sem CRM no ar a mensagem não pode sumir: volta para a fila e tenta de novo.
    inboundQueue = batch.concat(inboundQueue).slice(-80);
    console.warn('[rea] ingestão no CRM falhou', cause);
    if (inboundTimer === undefined) {
      inboundTimer = window.setTimeout(() => {
        inboundTimer = undefined;
        void flushInbound();
      }, 5000);
    }
  } finally {
    inboundFlushing = false;
    if (inboundQueue.length && inboundTimer === undefined) {
      inboundTimer = window.setTimeout(() => {
        inboundTimer = undefined;
        void flushInbound();
      }, 1500);
    }
  }
}

function settleWaiter(peerId: string, mid: number): void {
  const index = waiters.findIndex((waiter) => waiter.peerId === peerId && waiter.account === activeAccount);
  if (index < 0) return;
  const [waiter] = waiters.splice(index, 1);
  window.clearTimeout(waiter.timer);
  waiter.resolve(mid);
}

function waitForSentMid(peerId: string): Promise<number | null> {
  if (!activeAccount) return Promise.resolve(null);
  return new Promise((resolve) => {
    const waiter: MidWaiter = {
      account: activeAccount!,
      peerId,
      resolve,
      timer: window.setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        resolve(null);
      }, SEND_MID_TIMEOUT_MS),
    };
    waiters.push(waiter);
  });
}

function localPeerId(raw: string) {
  return getPeerId(`u${raw}`);
}

async function replyToMidOf(item: ReaOutboxItem): Promise<number | undefined> {
  if (!item.replyToProviderId) return undefined;
  const peerId = localPeerId(item.peerId);
  const message = (await (managers().appMessagesManager.getMessageByPeer(
    peerId,
    Number(item.replyToProviderId),
  ) as any)) as { mid?: number } | undefined;
  return message?.mid;
}

async function sendOutboxItem(item: ReaOutboxItem): Promise<void> {
  const {appMessagesManager, appPeersManager} = managers();
  const peerId = localPeerId(item.peerId);

  for (const providerId of item.media?.deleteProviderMessageIds ?? []) {
    try {
      await appMessagesManager.deleteMessages(peerId, [Number(providerId)], true);
    } catch {
      // apagar a prévia antiga é best-effort
    }
  }

  try {
    await appMessagesManager.setTyping(
      peerId,
      { _: item.media ? 'sendMessageUploadPhotoAction' : 'sendMessageTypingAction' } as any,
      true,
    );
  } catch {
    // presença é cosmética
  }

  const replyToMsgId = await replyToMidOf(item);
  if (!item.media) {
    await appMessagesManager.sendText({
      peerId,
      text: item.body ?? '',
      ...(replyToMsgId ? { replyToMsgId } : {}),
    });
    return;
  }

  const blob = await fetchOutboxMedia(item.id);
  const file = new File([blob], item.media.fileName || 'arquivo', {
    type: item.media.mimeType || blob.type || 'application/octet-stream',
  });
  await appMessagesManager.sendFile({
    peerId,
    file,
    isMedia: item.media.kind !== 'document',
    caption: item.body ?? '',
    ...(replyToMsgId ? { replyToMsgId } : {}),
  });
}

async function runOutboxCycle(): Promise<void> {
  if (polling) return;
  const accountUserId = currentAccountUserId();
  if (!accountUserId || !(await ensureReaSession())) return;
  polling = true;
  try {
    const { items } = await claimOutbox(MAX_BATCH);
    if (!items.length) return;
    const results: ReaOutboxAck[] = [];
    for (const item of items) {
      if (currentAccountUserId() !== accountUserId) break;
      const sentMid = waitForSentMid(item.peerId);
      try {
        await sendOutboxItem(item);
        const mid = await sentMid;
        results.push({
          id: item.id,
          status: 'sent',
          providerMessageId: mid ? String(mid) : null,
        });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        results.push({ id: item.id, status: 'failed', error: message.slice(0, 300) });
      }
    }
    if (results.length) await ackOutbox(results);
  } catch (cause) {
    console.warn('[rea] fila de entrega falhou', cause);
  } finally {
    polling = false;
  }
}

function schedulePoll(): void {
  window.clearTimeout(pollTimer);
  pollTimer = window.setTimeout(async () => {
    await runOutboxCycle();
    if (activeAccount) schedulePoll();
  }, POLL_MS);
}

function onInbound(event: { message: any }): void {
  enqueueInbound(eventOfMessage(event.message));
}

function onSent(event: { mid: number; message: any }): void {
  const peerId = peerIdOf(event.message);
  if (peerId) settleWaiter(peerId, event.mid);
}

function stopDelivery(): void {
  window.clearTimeout(pollTimer);
  pollTimer = undefined;
  window.clearTimeout(inboundTimer);
  inboundTimer = undefined;
  for (const waiter of waiters.splice(0)) {
    window.clearTimeout(waiter.timer);
    waiter.resolve(null);
  }
  activeAccount = null;
}

/** (Re)liga a entrega para a conta ativa desta aba. */
export async function startReaDelivery(): Promise<void> {
  if (!started) {
    started = true;
    rootScope.addEventListener('rea_message_new', onInbound);
    rootScope.addEventListener('message_sent', onSent);
  }
  const accountUserId = currentAccountUserId();
  if (!accountUserId || !(await ensureReaSession())) {
    stopDelivery();
    return;
  }
  if (activeAccount === accountUserId && pollTimer !== undefined) return;
  stopDelivery();
  activeAccount = accountUserId;
  schedulePoll();
  void flushInbound();
}

export function stopReaDelivery(): void {
  stopDelivery();
}
