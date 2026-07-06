let analyserCtx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let freqData: Uint8Array<ArrayBuffer> = new Uint8Array(0);

export function setup(stream: MediaStream): void {
  teardown();
  analyserCtx = new AudioContext();
  if (analyserCtx.state === 'suspended') void analyserCtx.resume();
  const source = analyserCtx.createMediaStreamSource(stream);
  analyser = analyserCtx.createAnalyser();
  analyser.fftSize = 256;
  freqData = new Uint8Array(analyser.frequencyBinCount) as Uint8Array<ArrayBuffer>;
  source.connect(analyser);
}

// For preview playback — avoids captureStream() which has Firefox compatibility issues.
// Routes audio through Web Audio to speakers AND provides frequency data.
export function setupFromElement(audioEl: HTMLAudioElement): void {
  teardown();
  const ctx = new AudioContext();
  analyserCtx = ctx;
  const source = ctx.createMediaElementSource(audioEl);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  freqData = new Uint8Array(analyser.frequencyBinCount) as Uint8Array<ArrayBuffer>;
  source.connect(analyser);
  source.connect(ctx.destination);
  // Use local `ctx` reference — the module-level `analyserCtx` may be null by the time this fires
  ctx.addEventListener('statechange', () => {
    if (ctx.state === 'suspended') void ctx.resume();
  });
  if (ctx.state === 'suspended') void ctx.resume();
}

export function teardown(): void {
  if (analyserCtx) { void analyserCtx.close(); analyserCtx = null; analyser = null; freqData = new Uint8Array(0) as Uint8Array<ArrayBuffer>; }
  mockData = null;
}

// Offline rendering injects pre-computed frequency data instead of live analyser output.
let mockData: Uint8Array | null = null;
export function setMockData(data: Uint8Array | null): void { mockData = data; }

export function getFreqData(): Uint8Array {
  if (mockData !== null) return mockData;
  if (analyser) analyser.getByteFrequencyData(freqData);
  return freqData;
}

export function getEnergy(): number {
  const data = mockData ?? freqData;
  if (data.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return sum / (data.length * 255);
}
