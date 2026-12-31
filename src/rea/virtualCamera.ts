/**
 * Câmera virtual do painel: um vídeo salvo vira a faixa de vídeo (e o áudio)
 * enviada ao Telegram. Os ajustes da configuração do CRM valem igual ao
 * Módulo 1: espera com blur no primeiro frame, loop e encerramento no fim.
 */

export type VirtualCameraConfig = {
  waitingSeconds?: number;
  waitingMessage?: string | null;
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
  /** No videochat em grupo, a espera borrada cobre a tela toda (sem letterbox). */
  fillWaiting: boolean;
  /**
   * Fase do vídeo da câmera virtual do grupo: na ESPERA o canvas é 16:9
   * (1280x720), o mesmo formato do PC — o player nativo do app não ativa o
   * layout de tela central + fundo desfocado com um vídeo horizontal. Quando a
   * espera acaba, o canvas vira 9:16 (720x1280) para o vídeo real em pé.
   */
  stage: 'waiting' | 'video';
  startedAt: number;
  ended: boolean;
  rafId: number;
};

let session: CameraSession | null = null;

function stopSession(s: CameraSession): void {
  if (s.rafId) window.cancelAnimationFrame(s.rafId);
  s.stream.getTracks().forEach((track) => track.stop());
  s.audioStream?.getTracks().forEach((track) => track.stop());
  void s.audioContext?.close().catch(() => {});
  s.video.pause();
  s.video.removeAttribute('src');
  s.video.load();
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
  const loopEnabled = Boolean(config.loopEnabled);
  const maxDurationSec = Math.max(0, Math.floor(config.maxDurationSec ?? 0));
  const autoStopEnabled = Boolean(config.autoStopEnabled) && maxDurationSec > 0;
  const blurEnabled = Boolean(config.blurEnabled) && waitingSeconds > 0;
  // No videochat em grupo a censura é mais forte (tela toda + blur maior).
  const fillWaiting = Boolean(options.fillWaiting);
  const blurIntensity = Math.min(
    fillWaiting ? 300 : 30,
    Math.max(2, Math.round(config.blurIntensity ?? (fillWaiting ? 250 : 15))),
  );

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
    // Grupo: o canvas começa 16:9 (1280x720) na ESPERA — um vídeo horizontal
    // não ativa o layout de "tela central + fundo desfocado" do player nativo
    // do app (que duplica quando o vídeo é vertical), então a espera chega ao
    // lead sem a segunda tela. O frame desfocado cobre o canvas inteiro. Quando
    // a espera acaba, o draw() vira o canvas para 9:16 (720x1280) e mostra o
    // vídeo real em pé.
    canvas.width = even(1280);
    canvas.height = even(720);
  } else {
    const scale = Math.min(1, 1280 / Math.max(width, height));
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
    fillWaiting,
    stage: fillWaiting ? 'waiting' : 'video',
    startedAt: performance.now(),
    ended: false,
    rafId: 0,
  };
  session = s;

  const blurPx = Math.max(2, Math.round(blurIntensity * (canvas.width / 1280)));

  const draw = () => {
    const current = session;
    if (current !== s) return;
    const now = performance.now();

    if (!s.ended && s.waitingUntil && now >= s.waitingUntil) {
      s.waitingUntil = 0;
      // A espera acabou: o vídeo real entra em pé (9:16), então o canvas vira
      // 9:16. Trocar width/height limpa o canvas e o captureStream reenvia no
      // novo formato (o SFU renegocia; no app nativo pode piscar uma vez).
      if (s.fillWaiting && s.stage === 'waiting') {
        s.stage = 'video';
        canvas.width = even(720);
        canvas.height = even(1280);
      }
      element.play().catch(() => {});
    }

    if (s.autoStopEnabled && (now - s.startedAt) / 1000 >= s.maxDurationSec) {
      endSession('max-duration');
    }

    if (element.readyState >= 2 && element.videoWidth && element.videoHeight) {
      const waitingNow = s.fillWaiting ? now < s.waitingUntil : false;
      const vw = element.videoWidth;
      const vh = element.videoHeight;
      if (s.fillWaiting) {
        // Grupo: na ESPERA o canvas é 16:9 e o frame desfocado cobre a tela
        // toda (cover, blur forte). Quando o vídeo real inicia, o canvas já virou
        // 9:16 e o vídeo entra contido (contain, sem esticar e sem tela cheia),
        // sobre o canvas limpo.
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
    }

    s.rafId = window.requestAnimationFrame(draw);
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
