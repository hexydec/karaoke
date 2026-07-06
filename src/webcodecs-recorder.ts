import { Muxer as Mp4Muxer, ArrayBufferTarget as Mp4Target } from 'mp4-muxer';
import { Muxer as WebmMuxer, ArrayBufferTarget as WebmTarget } from 'webm-muxer';
import type { Cue, StyleConfig, VizConfig } from './types';
import { drawFrame } from './canvas-renderer';
import * as AudioVisualizer from './audio-visualizer';

// ── Public API ────────────────────────────────────────────────────────────────

export function isSupported(): boolean {
  return typeof VideoEncoder !== 'undefined'
    && typeof AudioEncoder !== 'undefined'
    && typeof VideoFrame !== 'undefined'
    && typeof AudioData !== 'undefined';
}

let _abort = false;
export function abort(): void { _abort = true; }

export interface RenderOptions {
  format: 'mp4' | 'webm';
  canvas: HTMLCanvasElement;
  audioURL: string;
  bgImage: HTMLImageElement | null;
  cues: Cue[];
  style: StyleConfig;
  vizConfig: VizConfig;
  onProgress: (ratio: number, label: string) => void;
}

export async function render(opts: RenderOptions): Promise<Blob | null> {
  _abort = false;
  try {
    return await doRender(opts);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg !== 'aborted') opts.onProgress(0, `Render failed: ${msg}`);
    return null;
  } finally {
    AudioVisualizer.setMockData(null);
    _abort = false;
  }
}

// ── Implementation ────────────────────────────────────────────────────────────

async function doRender(opts: RenderOptions): Promise<Blob> {
  const { format, canvas, audioURL, bgImage, cues, style, vizConfig, onProgress } = opts;

  // Fetch and decode audio into raw PCM
  onProgress(0, 'Decoding audio…');
  const resp = await fetch(audioURL);
  const rawBuffer = await resp.arrayBuffer();
  const tmpCtx = new AudioContext();
  const audioBuffer = await tmpCtx.decodeAudioData(rawBuffer);
  await tmpCtx.close();

  const W = canvas.width;
  const H = canvas.height;
  const FPS = 30;
  const duration = audioBuffer.duration;
  const totalFrames = Math.ceil(duration * FPS);
  const sampleRate = audioBuffer.sampleRate;
  const numChannels = Math.min(audioBuffer.numberOfChannels, 2);

  if (format === 'mp4') {
    return renderMp4({ W, H, FPS, totalFrames, sampleRate, numChannels, audioBuffer, bgImage, cues, style, vizConfig, canvas, onProgress });
  } else {
    return renderWebm({ W, H, FPS, totalFrames, sampleRate, numChannels, audioBuffer, bgImage, cues, style, vizConfig, canvas, onProgress });
  }
}

interface EncodeCtx {
  W: number; H: number; FPS: number; totalFrames: number;
  sampleRate: number; numChannels: number; audioBuffer: AudioBuffer;
  bgImage: HTMLImageElement | null;
  cues: Cue[]; style: StyleConfig; vizConfig: VizConfig;
  canvas: HTMLCanvasElement;
  onProgress: (r: number, l: string) => void;
}

// Try codec candidates in order, return the first one the browser supports.
async function pickH264Codec(width: number, height: number, framerate: number): Promise<string> {
  // Ordered from most compatible to most capable.
  // Level 4.2 (0x2A=42) handles coded areas up to 8704 macroblocks (~1080p).
  // Level 5.1 (0x33=51) handles up to 36864 (~8K) — fallback for unusual sizes.
  const candidates = ['avc1.4D002A', 'avc1.64002A', 'avc1.640033'];
  for (const codec of candidates) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width, height, framerate, bitrate: 6_000_000 });
      if (r.supported) return codec;
    } catch { /* try next */ }
  }
  throw new Error(`No supported H.264 codec for ${width}×${height} — try WebM instead`);
}

async function renderMp4(c: EncodeCtx): Promise<Blob> {
  const target = new Mp4Target();
  const muxer = new Mp4Muxer({
    target,
    video: { codec: 'avc', width: c.W, height: c.H, frameRate: c.FPS },
    audio: { codec: 'aac', sampleRate: c.sampleRate, numberOfChannels: c.numChannels },
    fastStart: 'in-memory',
  });

  const h264 = await pickH264Codec(c.W, c.H, c.FPS);
  const ve = new VideoEncoder({ output: (ch, m) => muxer.addVideoChunk(ch, m), error: console.error });
  ve.configure({ codec: h264, width: c.W, height: c.H, bitrate: 6_000_000, framerate: c.FPS });

  const ae = new AudioEncoder({ output: (ch, m) => muxer.addAudioChunk(ch, m), error: console.error });
  ae.configure({ codec: 'mp4a.40.2', sampleRate: c.sampleRate, numberOfChannels: c.numChannels, bitrate: 192_000 });

  await encodeFrames(ve, ae, c);

  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}

async function renderWebm(c: EncodeCtx): Promise<Blob> {
  const target = new WebmTarget();
  const muxer = new WebmMuxer({
    target,
    video: { codec: 'vp8', width: c.W, height: c.H },
    audio: { codec: 'opus', sampleRate: c.sampleRate, numberOfChannels: c.numChannels, bitDepth: 32 },
  });

  const ve = new VideoEncoder({ output: (ch, m) => muxer.addVideoChunk(ch, m), error: console.error });
  ve.configure({ codec: 'vp8', width: c.W, height: c.H, bitrate: 4_000_000, framerate: c.FPS });

  const ae = new AudioEncoder({ output: (ch, m) => muxer.addAudioChunk(ch, m), error: console.error });
  ae.configure({ codec: 'opus', sampleRate: c.sampleRate, numberOfChannels: c.numChannels, bitrate: 128_000 });

  await encodeFrames(ve, ae, c);

  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/webm' });
}

async function encodeFrames(ve: VideoEncoder, ae: AudioEncoder, c: EncodeCtx): Promise<void> {
  const { W, H, FPS, totalFrames, sampleRate, numChannels, audioBuffer,
          bgImage, cues, style, vizConfig, canvas, onProgress } = c;

  // Read canvas pixels to CPU memory via getImageData — avoids all GPU texture readback
  // issues that occur when creating VideoFrame directly from a hardware-accelerated canvas.
  const ctx2d = canvas.getContext('2d')!;

  // Smoothing state for frequency visualiser — matches AnalyserNode.smoothingTimeConstant = 0.8
  const smoothedMags = new Float32Array(128);

  // Video frames
  for (let f = 0; f < totalFrames; f++) {
    if (_abort) throw new Error('aborted');

    // Throttle: don't get too far ahead of the encoder
    while (ve.encodeQueueSize > 10) {
      await new Promise<void>(r => setTimeout(r, 5));
    }

    const t = f / FPS;
    AudioVisualizer.setMockData(computeFreqData(audioBuffer, t, smoothedMags));
    drawFrame(bgImage, cues, t, style, vizConfig);

    const { data } = ctx2d.getImageData(0, 0, W, H);
    const frame = new VideoFrame(data, {
      format: 'RGBA',
      codedWidth: W,
      codedHeight: H,
      timestamp: Math.round(t * 1_000_000),
      duration: Math.round(1_000_000 / FPS),
      layout: [{ offset: 0, stride: W * 4 }],  // explicit stride prevents encoder misreading row width
    });
    ve.encode(frame, { keyFrame: f % 150 === 0 });
    frame.close();

    if (f % 5 === 0) {
      onProgress(f / totalFrames * 0.7, `Rendering frame ${f + 1} / ${totalFrames}…`);
      await new Promise<void>(r => setTimeout(r, 0)); // yield to keep UI responsive
    }
  }

  // Audio chunks
  const chunkFrames = 4096;
  for (let offset = 0; offset < audioBuffer.length; offset += chunkFrames) {
    if (_abort) throw new Error('aborted');
    const frameCount = Math.min(chunkFrames, audioBuffer.length - offset);
    const timestamp = Math.round((offset / sampleRate) * 1_000_000);
    const planar = buildPlanarBuffer(audioBuffer, offset, frameCount, numChannels);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: frameCount,
      numberOfChannels: numChannels,
      timestamp,
      data: planar.buffer as ArrayBuffer,
    });
    ae.encode(audioData);
    audioData.close();
    onProgress(0.7 + (offset / audioBuffer.length) * 0.2, 'Encoding audio…');
  }

  onProgress(0.9, 'Finalising…');
  await ve.flush();
  await ae.flush();
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function buildPlanarBuffer(buf: AudioBuffer, offset: number, frameCount: number, channels: number): Float32Array {
  const result = new Float32Array(frameCount * channels);
  for (let c = 0; c < channels; c++) {
    result.set(buf.getChannelData(c).subarray(offset, offset + frameCount), c * frameCount);
  }
  return result;
}

// Compute frequency spectrum matching AnalyserNode (fftSize=256, smoothingTimeConstant=0.8,
// minDecibels=-100, maxDecibels=-30). smoothedMags is updated in-place each call so that
// the exponential moving average carries across frames, replicating the live preview.
function computeFreqData(buf: AudioBuffer, timeSeconds: number, smoothedMags: Float32Array): Uint8Array {
  const FFT_SIZE = 256;
  const SMOOTHING = 0.8;
  const ch = buf.getChannelData(0);
  const centre = Math.floor(timeSeconds * buf.sampleRate);

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);

  for (let i = 0; i < FFT_SIZE; i++) {
    const idx = centre - (FFT_SIZE >> 1) + i;
    const sample = (idx >= 0 && idx < ch.length) ? ch[idx] : 0;
    const w = 0.5 * (1 - Math.cos(2 * Math.PI * i / (FFT_SIZE - 1)));
    re[i] = sample * w;
  }

  fft(re, im, FFT_SIZE);

  const bins = FFT_SIZE >> 1;
  const result = new Uint8Array(bins);
  for (let i = 0; i < bins; i++) {
    const rawMag = Math.sqrt(re[i] * re[i] + im[i] * im[i]) / FFT_SIZE;
    // EMA smoothing on linear magnitudes, matching AnalyserNode.smoothingTimeConstant
    smoothedMags[i] = SMOOTHING * smoothedMags[i] + (1 - SMOOTHING) * rawMag;
    const db = smoothedMags[i] > 1e-10 ? 20 * Math.log10(smoothedMags[i]) : -100;
    result[i] = Math.max(0, Math.min(255, Math.round((db + 100) / 70 * 255)));
  }
  return result;
}

// Cooley-Tukey radix-2 DIT FFT (in-place, n must be a power of two)
function fft(re: Float32Array, im: Float32Array, n: number): void {
  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  // Butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      for (let k = 0; k < (len >> 1); k++) {
        const uRe = re[i + k],                uIm = im[i + k];
        const vRe = re[i + k + (len >> 1)] * curRe - im[i + k + (len >> 1)] * curIm;
        const vIm = re[i + k + (len >> 1)] * curIm + im[i + k + (len >> 1)] * curRe;
        re[i + k]              = uRe + vRe;   im[i + k]              = uIm + vIm;
        re[i + k + (len >> 1)] = uRe - vRe;   im[i + k + (len >> 1)] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm        = curRe * wIm + curIm * wRe;
        curRe        = nextRe;
      }
    }
  }
}

