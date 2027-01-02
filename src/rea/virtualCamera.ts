/**
 * Câmera virtual do painel: um vídeo salvo vira a faixa de vídeo (e o áudio)
 * enviada ao Telegram. Os ajustes da configuração do CRM valem igual ao
 * Módulo 1: espera com blur no primeiro frame, loop e encerramento no fim.
 */

export type VirtualCameraConfig = {
  waitingSeconds?: number;
  waitingMessage?: string | null;
  chatWaitingEnabled?: boolean;
  blurEnabled?: boolean;
  blurIntensity?: number;
  loopEnabled?: boolean;
  autoStopEnabled?: boolean;
  maxDurationSec?: number;
};

export type VirtualCameraOptions = {
  config?: VirtualCameraConfig | null;
  videoTitle?: string | null;
  configName?: string | null;
  /**
   * Grupo/canal: durante a espera, o frame borrado preenche o canvas inteiro
   * (sem letterbox, cobre a tela cheia do lead). Quando o vídeo entra, volta ao
   * tamanho real. Usado só no videochat em grupo.
   */
  fillWaiting?: boolean;
  /**
   * Chamado quando a espera com chat termina. Nesse modo a câmera fica
   * desligada durante a espera (sem faixa de vídeo publicada); o chamador usa
   * este callback para ligar o vídeo no videochat do grupo no momento certo.
   */
  onWaitingEnded?: () => void;
  /** Chamado quando o vídeo/vídeo + configuração terminam. */
  onEnded?: (reason: 'video-end' | 'max-duration') => void;
};

export type VirtualCameraStatus = {
  videoTitle: string | null;
  configName: string | null;
  waiting: boolean;
  waitingSeconds: number;
  waitingRemainingSeconds: number;
  positionSeconds: number;
  durationSeconds: number;
  elapsedSeconds: number;
  loopEnabled: boolean;
  autoStopEnabled: boolean;
  maxDurationSec: number;
  blurEnabled: boolean;
  blurIntensity: number;
  waitingMessage: string | null;
  ended: boolean;
};

type CameraSession = {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  stream: MediaStream;
  audioContext: AudioContext | null;
  audioStream: MediaStream | null;
  options: VirtualCameraOptions;
  waitingUntil: number;
  loopEnabled: boolean;
  autoStopEnabled: boolean;
  maxDurationSec: number;
  blurEnabled: boolean;
  blurIntensity: number;
  waitingSeconds: number;
  waitingMessage: string | null;
  chatWaitingEnabled: boolean;
  /** No videochat em grupo, a espera borrada cobre a tela toda (sem letterbox). */
  fillWaiting: boolean;
  startedAt: number;
  ended: boolean;
  rafId: number;
  /** Chave do último frame desenhado; evita redesenhar um frame congelado. */
  lastDrawKey: string;
};

let session: CameraSession | null = null;

/**
 * Mixer persistente que soma o microfone da chamada ao áudio do vídeo salvo.
 * Usa o AudioContext da própria câmera (já resumido pelo gesto que a ligou)
 * em vez de criar um novo por chamada, que podia nascer suspenso por autoplay
 * e mandar silêncio. Um único slot de microfone é reconectado a cada chamada,
 * para não acumular mics de chamadas anteriores.
 */
let mixerDestination: MediaStreamAudioDestinationNode | null = null;
let mixerMicSource: MediaStreamAudioSourceNode | null = null;
let mixerVideoSource: MediaStreamAudioSourceNode | null = null;
let mixerVideoTrackId: string | null = null;

function mixVirtualAudio(micStream: MediaStream | null): MediaStreamTrack | null {
  const camera = session;
  const videoAudio = camera?.audioStream?.getAudioTracks()[0];
  if (!camera || !videoAudio) return null;
  const context = camera.audioContext;
  if (!context) return null;
  try {
    // A faixa de áudio do vídeo pode ser recapturada/recriada entre chamadas;
    // reconecta se ela mudou ou parou, para o áudio não sumir até mexer no mic.
    if (!mixerDestination) {
      mixerDestination = context.createMediaStreamDestination();
      void context.resume().catch(() => {});
    }
    if (mixerVideoSource) {
      if (mixerVideoTrackId !== videoAudio.id || videoAudio.readyState === 'ended') {
        mixerVideoSource.disconnect();
        mixerVideoSource = null;
        mixerVideoTrackId = null;
      }
    }
    if (!mixerVideoSource) {
      mixerVideoSource = context.createMediaStreamSource(new MediaStream([videoAudio]));
      mixerVideoSource.connect(mixerDestination);
      mixerVideoTrackId = videoAudio.id;
    }
    // Troca o microfone desta chamada sem vazar o anterior.
    if (mixerMicSource) {
      mixerMicSource.disconnect();
      mixerMicSource = null;
    }
    if (micStream && micStream.getAudioTracks().length) {
      mixerMicSource = context.createMediaStreamSource(micStream);
      mixerMicSource.connect(mixerDestination);
    }
    const [mixed] = mixerDestination.stream.getAudioTracks();
    return mixed ? mixed.clone() : null;
  } catch {
    return null;
  }
}

/** Soma o microfone à faixa do vídeo salvo e devolve o áudio misturado. */
export function mixVirtualAudioInto(micStream: MediaStream | null): MediaStreamTrack | null {
  return mixVirtualAudio(micStream);
}

function stopSession(s: CameraSession): void {
  if (s.rafId) window.cancelAnimationFrame(s.rafId);
  s.stream.getTracks().forEach((track) => track.stop());
  s.audioStream?.getTracks().forEach((track) => track.stop());
  void s.audioContext?.close().catch(() => {});
  s.video.pause();
  s.video.removeAttribute('src');
  s.video.load();
  // Os nós do mixer apontam para este contexto; invalida-os junto.
  if (s === session) {
    mixerDestination = null;
    mixerMicSource = null;
    mixerVideoSource = null;
    mixerVideoTrackId = null;
  }
}

export function isVirtualCameraActive(): boolean {
  return !!session;
}

/** Faixa clonada para cada pedido de stream da chamada. */
export function getVirtualVideoTrack(): MediaStreamTrack | null {
  const track = session?.stream.getVideoTracks()[0];
  return track ? track.clone() : null;
}

/**
 * Áudio do vídeo salvo (com o microfone somado depois em getCallStream).
 * `null` quando a câmera virtual não está ativa.
 */
export function getVirtualAudioTrack(): MediaStreamTrack | null {
  void session?.audioContext?.resume().catch(() => {});
  const track = session?.audioStream?.getAudioTracks()[0];
  return track ? track.clone() : null;
}

/**
 * True só durante a espera do videochat de grupo (câmera virtual com
 * `fillWaiting`): nesse período o canvas já desenha o frame desfocado cobrindo
 * a tela toda, e o tile do operador esconde o vídeo central para não haver
 * duas telas sobrepostas. Fora da espera, ou em chamadas sem câmera virtual,
 * retorna false e nada muda.
 */
export function isVirtualCameraWaiting(): boolean {
  const s = session;
  return !!s && s.fillWaiting && !s.ended && s.waitingUntil > 0 && performance.now() < s.waitingUntil;
}

/**
 * True enquanto houver um videochat de grupo rodando com câmera virtual
 * (`fillWaiting`), na espera ou já no vídeo real. Marca o tile do operador
 * para que os dois estados sejam exclusivos — na espera só a tela cheia
 * desfocada; fora dela só o vídeo, sem o blur de fundo duplicado.
 */
export function isVirtualCameraGroup(): boolean {
  const s = session;
  return !!s && s.fillWaiting && !s.ended;
}

export function getVirtualCameraStatus(): VirtualCameraStatus | null {
  const s = session;
  if (!s) return null;
  const now = performance.now();
  const waiting = now < s.waitingUntil;
  const video = s.video;
  return {
    videoTitle: s.options.videoTitle ?? null,
    configName: s.options.configName ?? null,
    waiting,
    waitingSeconds: s.waitingSeconds,
    waitingRemainingSeconds: waiting ? Math.ceil((s.waitingUntil - now) / 1000) : 0,
    positionSeconds: video.currentTime || 0,
    durationSeconds: Number.isFinite(video.duration) ? video.duration : 0,
    elapsedSeconds: Math.max(0, (now - s.startedAt) / 1000),
    loopEnabled: s.loopEnabled,
    autoStopEnabled: s.autoStopEnabled,
    maxDurationSec: s.maxDurationSec,
    blurEnabled: s.blurEnabled,
    blurIntensity: s.blurIntensity,
    waitingMessage: s.waitingMessage,
    ended: s.ended,
  };
}

export function stopVirtualCamera(): void {
  if (session) {
    stopSession(session);
    session = null;
  }
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

function endSession(reason: 'video-end' | 'max-duration'): void {
  const s = session;
  if (!s || s.ended) return;
  s.ended = true;
  s.video.pause();
  try {
    s.options.onEnded?.(reason);
  } catch {
    /* o chamador decide o que fazer; nada para esperar aqui */
  }
}

export async function startVirtualCamera(url: string, options: VirtualCameraOptions = {}): Promise<void> {
  stopVirtualCamera();

  const config = options.config ?? {};
  const waitingSeconds = Math.max(0, Math.floor(config.waitingSeconds ?? 0));
  // "Tela de espera com chat": durante a espera não publicamos faixa de vídeo —
  // a câmera fica desligada e o lead não vê nada. O chamador liga o vídeo
  // quando a contagem termina (onWaitingEnded).
  const chatWaitingEnabled = Boolean(config.chatWaitingEnabled) && waitingSeconds > 0;
  const loopEnabled = Boolean(config.loopEnabled);
  const maxDurationSec = Math.max(0, Math.floor(config.maxDurationSec ?? 0));
  const autoStopEnabled = Boolean(config.autoStopEnabled) && maxDurationSec > 0;
  const blurEnabled = Boolean(config.blurEnabled) && waitingSeconds > 0;
  // No videochat em grupo a censura é mais forte (tela toda + blur maior).
  const fillWaiting = Boolean(options.fillWaiting);
  // Censura de 67% em TODA capa da tela de espera: o valor percentual vira o
  // pixel de blur mais forte (67% do teto daquele ramo), independente do valor
  // pequeno (2–30) que a configuração do CRM guarda como intensidade relativa.
  const maxBlur = fillWaiting ? 700 : 48;
  const blurIntensity = Math.min(maxBlur, Math.max(2, Math.round(0.67 * maxBlur)));

  const element = document.createElement('video');
  element.muted = true;
  element.loop = false;
  element.playsInline = true;
  element.preload = 'auto';
  element.crossOrigin = 'anonymous';

  await new Promise<void>((resolve, reject) => {
    element.addEventListener('loadeddata', () => resolve(), { once: true });
    element.addEventListener(
      'error',
      () => reject(new Error('O navegador não conseguiu abrir o vídeo salvo.')),
      { once: true },
    );
    element.src = url;
    element.load();
  });

  element.currentTime = 0;
  // A espera congela o primeiro frame, como o tpad do motor no Módulo 1.
  const waiting = waitingSeconds > 0;
  if (!waiting) {
    await element.play().catch(() => {
      throw new Error('O navegador bloqueou a reprodução do vídeo salvo.');
    });
  }

  const width = element.videoWidth;
  const height = element.videoHeight;
  if (!width || !height) {
    throw new Error('O vídeo salvo não tem imagem para usar na chamada.');
  }
  const canvas = document.createElement('canvas');
  if (fillWaiting) {
    // Grupo: o canvas é 9:16 vertical (720x1280), o formato do vídeo de celular.
    // Na espera o frame desfocado cobre o canvas inteiro (cover) e preenche a
    // tela retrato do lead; ao entrar, o vídeo 9:16 volta contido (contain),
    // sem tela cheia — sem o blur nativo de fundo duplicado atrás.
    canvas.width = even(720);
    canvas.height = even(1280);
  } else {
    // DM/live: sobe até 1080p (1920 de largura) para o vídeo salvo chegar com
    // a qualidade real ao lead, sem o teto antigo de 720p.
    const scale = Math.min(1, 1920 / Math.max(width, height));
    canvas.width = even(width * scale);
    canvas.height = even(height * scale);
  }
  const context = canvas.getContext('2d');
  if (!context) {
    element.pause();
    throw new Error('Este navegador não conseguiu preparar a câmera virtual.');
  }
  context.drawImage(element, 0, 0, canvas.width, canvas.height);
  const stream = canvas.captureStream(30);
  const track = stream.getVideoTracks()[0];
  if (!track) {
    stream.getTracks().forEach((item) => item.stop());
    element.pause();
    throw new Error('Este navegador não conseguiu capturar o vídeo salvo.');
  }
  track.contentHint = 'motion';

  // Áudio do vídeo salvo por WebAudio: o elemento fica mudo para o operador,
  // mas a faixa do MediaStreamDestination vai para o lead.
  let audioContext: AudioContext | null = null;
  let audioStream: MediaStream | null = null;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      audioContext = new Ctor();
      const source = audioContext.createMediaElementSource(element);
      const destination = audioContext.createMediaStreamDestination();
      source.connect(destination);
      audioStream = destination.stream;
      await audioContext.resume().catch(() => {});
    }
  } catch {
    audioContext = null;
    audioStream = null;
  }

  const s: CameraSession = {
    video: element,
    canvas,
    stream,
    audioContext,
    audioStream,
    options,
    waitingUntil: waiting ? performance.now() + waitingSeconds * 1000 : 0,
    loopEnabled,
    autoStopEnabled,
    maxDurationSec,
    blurEnabled,
    blurIntensity,
    waitingSeconds,
    waitingMessage: config.waitingMessage ?? null,
    chatWaitingEnabled,
    fillWaiting,
    startedAt: performance.now(),
    ended: false,
    rafId: 0,
    lastDrawKey: '',
  };
  session = s;

  const blurPx = Math.max(2, Math.round(blurIntensity * (canvas.width / 1280)));

  const draw = () => {
    const current = session;
    if (current !== s) return;
    const now = performance.now();

    if (!s.ended && s.waitingUntil && now >= s.waitingUntil) {
      const wasChatWait = s.chatWaitingEnabled;
      s.waitingUntil = 0;
      element.play().catch(() => {});
      // Tela de espera com chat: a câmera ficou desligada o tempo todo; aqui o
      // chamador publica o vídeo no videochat (onWaitingEnded → startVideoSharing).
      if (wasChatWait) {
        try {
          s.options.onWaitingEnded?.();
        } catch {
          /* o chamador decide; nada para esperar aqui */
        }
      }
    }

    if (s.autoStopEnabled && (now - s.startedAt) / 1000 >= s.maxDurationSec) {
      endSession('max-duration');
    }

    if (element.readyState >= 2 && element.videoWidth && element.videoHeight) {
      const waitingNow = s.fillWaiting ? now < s.waitingUntil : false;
      // O frame congelado da espera (ou um vídeo pausado) não muda: redesenhar
      // a cada rAF com blur(394px) em 720x1280 é o que trava o videochat de
      // grupo. Só desenha quando o estado (espera↔vídeo) ou o quadro muda.
      const frameTime = Math.floor(element.currentTime * 30);
      const drawKey = `${waitingNow ? 1 : 0}:${element.paused ? 0 : frameTime}`;
      if (drawKey !== s.lastDrawKey) {
        s.lastDrawKey = drawKey;
        redrawCanvas();
      }
    }

    s.rafId = window.requestAnimationFrame(draw);
  };

  const redrawCanvas = () => {
    if (element.readyState < 2 || !element.videoWidth || !element.videoHeight) return;
    const waitingNow = s.fillWaiting ? performance.now() < s.waitingUntil : false;
    const vw = element.videoWidth;
    const vh = element.videoHeight;
    if (s.fillWaiting) {
      // Grupo: o canvas é 9:16 (720x1280). Na ESPERA o frame desfocado cobre
      // o canvas todo (cover, blur forte) e preenche a tela retrato do lead;
      // no VÍDEO o frame entra contido (contain, sem esticar e sem tela
      // cheia), então não há blur nativo de fundo duplicado atrás.
      context.clearRect(0, 0, canvas.width, canvas.height);
      const scale = waitingNow
        ? Math.max(canvas.width / vw, canvas.height / vh)
        : Math.min(canvas.width / vw, canvas.height / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      context.filter = waitingNow && s.blurEnabled ? `blur(${blurPx}px)` : 'none';
      context.drawImage(element, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
      context.filter = 'none';
    } else {
      context.filter = waitingNow && s.blurEnabled ? `blur(${blurPx}px)` : 'none';
      context.drawImage(element, 0, 0, canvas.width, canvas.height);
      context.filter = 'none';
    }
  };
  s.rafId = window.requestAnimationFrame(draw);

  element.addEventListener('ended', () => {
    if (session !== s) return;
    if (s.loopEnabled) {
      element.currentTime = 0;
      void element.play().catch(() => {});
      return;
    }
    endSession('video-end');
  });

  return;
}
