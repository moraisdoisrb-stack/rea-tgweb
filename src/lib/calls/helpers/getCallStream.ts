import constraintSupported from '@environment/constraintSupport';
import pause from '@helpers/schedulers/pause';
import getStream from '@lib/calls/helpers/getStream';
import stopTrack from '@lib/calls/helpers/stopTrack';
import denoiseMicrophone, {RnnoiseLoadingError, shouldUseRnnoise} from '@lib/calls/noiseSuppression/noiseSuppression';
import {logger} from '@lib/logger';
import {getVirtualAudioTrack} from '../../../rea/virtualCamera';

const log = logger('getCallStream');
// A group call takes its microphone only once it has joined.
const ADOPTION_POLL_MS = 1000;
const ADOPTION_TIMEOUT_MS = 30000;

/**
 * The browser's suppression stood in for RNNoise while its model was still
 * loading: once the model is in, the call sending that microphone captures it
 * again, the way it changes devices, and gets RNNoise.
 */
async function upgradeWhenLoaded(track: MediaStreamTrack, loaded: Promise<unknown>) {
  try {
    await loaded;
    const {recaptureCallMicrophone} = await import('@lib/calls/applyDeviceToActiveCall');
    for(let waited = 0; waited <= ADOPTION_TIMEOUT_MS; waited += ADOPTION_POLL_MS) {
      // Hung up, switched to another device, or the switch turned off.
      if(track.readyState !== 'live' || !shouldUseRnnoise()) return;
      if(await recaptureCallMicrophone(track)) return;
      await pause(ADOPTION_POLL_MS);
    }
  } catch(err) {
    log.warn('moving the microphone onto RNNoise failed', err);
  }
}

/**
 * Soma o áudio do vídeo salvo (câmera virtual) à faixa que a chamada envia.
 * Fica depois do RNNoise de propósito: o modelo é de voz e trataria a música
 * e a fala do vídeo como ruído.
 */
async function withVirtualCameraAudio(stream: MediaStream): Promise<MediaStream> {
  if(!stream.getAudioTracks().length) return stream;
  const videoAudio = getVirtualAudioTrack();
  if(!videoAudio) return stream;

  try {
    const Ctor = window.AudioContext ?? (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if(!Ctor) {
      videoAudio.stop();
      return stream;
    }
    const context = new Ctor();
    const destination = context.createMediaStreamDestination();
    context.createMediaStreamSource(stream).connect(destination);
    context.createMediaStreamSource(new MediaStream([videoAudio])).connect(destination);
    await context.resume().catch(() => {});
    const [mixed] = destination.stream.getAudioTracks();
    if(!mixed) {
      videoAudio.stop();
      void context.close().catch(() => {});
      return stream;
    }
    // Fechar o contexto junto com a faixa evita deixar o áudio vivo depois
    // que a chamada termina. O clone do áudio do vídeo também termina quando
    // a câmera virtual é desligada (fim da chamada pelo painel).
    let cleaned = false;
    const cleanup = () => {
      if(cleaned) return;
      cleaned = true;
      videoAudio.stop();
      stream.getAudioTracks().forEach((track) => stopTrack(track));
      void context.close().catch(() => {});
    };
    mixed.addEventListener('ended', cleanup);
    videoAudio.addEventListener('ended', cleanup);
    return new MediaStream([mixed, ...stream.getVideoTracks()]);
  } catch(err) {
    log.warn('mixing the saved video audio failed', err);
    videoAudio.stop();
    return stream;
  }
}

/**
 * getStream for what a call sends: with the "Noise suppression" switch on,
 * the microphone comes back denoised by RNNoise (noiseSuppression.ts), and
 * was captured without the browser's own suppression for it. Previews, level
 * meters and voice messages stay on plain getStream.
 */
export default async function getCallStream(constraints: MediaStreamConstraints, muted?: boolean) {
  const stream = await getStream(constraints, muted);

  const result = await (async() => {
    if(!constraints.audio || !shouldUseRnnoise() || !stream.getAudioTracks().length) {
      return stream;
    }

    let loading: Promise<unknown>;
    try {
      return await denoiseMicrophone(stream);
    } catch(err) {
      log.warn('RNNoise did not start', err);
      if(err instanceof RnnoiseLoadingError) loading = err.loaded;
    }

    // Browsers do not switch their suppression on for a live track, so the
    // microphone is captured again with it rather than going out unprocessed.
    if(!constraintSupported('noiseSuppression')) {
      return stream;
    }

    const audio = typeof(constraints.audio) === 'object' ? constraints.audio : {};
    let replacement: MediaStream;
    try {
      replacement = await getStream({audio: {...audio, noiseSuppression: true}}, muted);
    } catch(err) {
      log.warn('recapturing the microphone failed', err);
      return stream;
    }

    stream.getAudioTracks().forEach((track) => stopTrack(track));
    const [microphone] = replacement.getAudioTracks();
    if(loading && microphone) {
      void upgradeWhenLoaded(microphone, loading);
    }

    return new MediaStream([...replacement.getAudioTracks(), ...stream.getVideoTracks()]);
  })();

  return constraints.audio ? withVirtualCameraAudio(result) : result;
}
