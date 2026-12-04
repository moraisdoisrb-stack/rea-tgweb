/**
 * Câmera virtual da chamada 1x1 no painel: um vídeo salvo vira a faixa de
 * vídeo enviada ao Telegram. O áudio da chamada continua sendo o microfone
 * real — só a câmera é substituída.
 */

let videoEl: HTMLVideoElement | null = null;
let canvasEl: HTMLCanvasElement | null = null;
let canvasStream: MediaStream | null = null;
let rafId = 0;

function stopDrawLoop(): void {
  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function drawFrame(): void {
  if (!videoEl || !canvasEl) return;
  const context = canvasEl.getContext('2d');
  if (context && videoEl.readyState >= 2 && videoEl.videoWidth && videoEl.videoHeight) {
    context.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
  }
  rafId = window.requestAnimationFrame(drawFrame);
}

export function isVirtualCameraActive(): boolean {
  return !!canvasStream;
}

/** Faixa clonada para cada pedido de stream da chamada. */
export function getVirtualVideoTrack(): MediaStreamTrack | null {
  const track = canvasStream?.getVideoTracks()[0];
  return track ? track.clone() : null;
}

export function stopVirtualCamera(): void {
  stopDrawLoop();
  canvasStream?.getTracks().forEach((track) => track.stop());
  canvasStream = null;
  if (videoEl) {
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
  }
  videoEl = null;
  canvasEl = null;
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

export async function startVirtualCamera(url: string): Promise<void> {
  stopVirtualCamera();

  const element = document.createElement('video');
  element.muted = true;
  element.loop = true;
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

  await element.play().catch(() => {
    throw new Error('O navegador bloqueou a reprodução do vídeo salvo.');
  });

  const width = element.videoWidth;
  const height = element.videoHeight;
  if (!width || !height) {
    throw new Error('O vídeo salvo não tem imagem para usar na chamada.');
  }
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = even(width * scale);
  canvas.height = even(height * scale);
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

  videoEl = element;
  canvasEl = canvas;
  canvasStream = stream;
  rafId = window.requestAnimationFrame(drawFrame);
}
