import type { Cue, StyleConfig, Position, AnimationType, Resolution, VizConfig, VizType, VizPosition } from './types';
import { parseSRT } from './srt-parser';
import { init as initCanvas, resize as resizeCanvas, drawFrame, drawPlaceholder } from './canvas-renderer';
import * as AudioRouter from './audio-router';
import * as AudioVisualizer from './audio-visualizer';
import * as Recorder from './recorder';
import * as WebCodecsRecorder from './webcodecs-recorder';
import * as PreviewPlayer from './preview-player';
import * as TapTimer from './tap-timer';

// ── App state ─────────────────────────────────────────────────────────────────

let bgImage: HTMLImageElement | null = null;
let audioURL: string | null = null;
let audioFileName = 'audio';
let selectedFont = 'Arial';
let cues: Cue[] = [];
let isPlaying = false;
let isRecording = false;
let scrubTime = 0;
let cachedDuration = 0;
let currentAudioEl: HTMLAudioElement | null = null;
let stopRecordingCallback: (() => void) | null = null;

// ── DOM refs ──────────────────────────────────────────────────────────────────

let canvas: HTMLCanvasElement;
let btnPlay: HTMLButtonElement;
let btnRecord: HTMLButtonElement;
let btnStop: HTMLButtonElement;
let statusEl: HTMLElement;
let progressEl: HTMLElement;
let progressBar: HTMLElement;
let timeCurrent: HTMLElement;
let timeTotal: HTMLElement;

// ── Initialisation ────────────────────────────────────────────────────────────

export function init(): void {
  canvas      = document.getElementById('canvas')       as HTMLCanvasElement;
  btnPlay     = document.getElementById('btn-play')     as HTMLButtonElement;
  btnRecord   = document.getElementById('btn-record')   as HTMLButtonElement;
  btnStop     = document.getElementById('btn-stop')     as HTMLButtonElement;
  statusEl    = document.getElementById('status')       as HTMLElement;
  progressEl  = document.getElementById('progress')     as HTMLElement;
  progressBar = document.getElementById('progress-bar') as HTMLElement;
  timeCurrent = document.getElementById('time-current') as HTMLElement;
  timeTotal   = document.getElementById('time-total')   as HTMLElement;

  initCanvas(canvas);
  drawPlaceholder();

  bindFileInputs();
  bindSubtitleTabs();
  bindResolutionRadios();
  bindRangeOutputs();
  bindEffectToggles();
  bindStyleRefresh();
  bindTimeline();

  btnPlay.addEventListener('click',   () => void onPlayClick());
  btnRecord.addEventListener('click', () => void onRecordClick());
  btnStop.addEventListener('click',   onStopClick);

  void populateFonts();
  updateButtonStates();
}

// ── Subtitle source tabs ──────────────────────────────────────────────────────

function bindSubtitleTabs(): void {
  const stabUpload  = document.getElementById('stab-upload')       as HTMLButtonElement;
  const stabTap     = document.getElementById('stab-tap')          as HTMLButtonElement;
  const panelUpload = document.getElementById('stab-panel-upload') as HTMLElement;
  const panelTap    = document.getElementById('stab-panel-tap')    as HTMLElement;

  stabUpload.addEventListener('click', () => {
    stabUpload.classList.add('active');
    stabTap.classList.remove('active');
    panelUpload.hidden = false;
    panelTap.hidden = true;
  });

  stabTap.addEventListener('click', () => {
    stabTap.classList.add('active');
    stabUpload.classList.remove('active');
    panelTap.hidden = false;
    panelUpload.hidden = true;
  });

  (document.getElementById('btn-tap-timer') as HTMLButtonElement).addEventListener('click', () => {
    TapTimer.open(audioURL, cues, (newCues) => {
      cues = newCues;
      const tapStatus = document.getElementById('tap-srt-status') as HTMLElement;
      tapStatus.textContent = `✓ ${cues.length} cue${cues.length !== 1 ? 's' : ''} loaded`;
      setStatus(`Tap timings applied: ${cues.length} cue${cues.length !== 1 ? 's' : ''}`);
      updateButtonStates();
    }, audioFileName);
  });
}

// ── File input bindings ───────────────────────────────────────────────────────

function bindFileInputs(): void {
  const inputImage = document.getElementById('input-image') as HTMLInputElement;
  const inputAudio = document.getElementById('input-audio') as HTMLInputElement;
  const inputSRT   = document.getElementById('input-srt')   as HTMLInputElement;

  inputImage.addEventListener('change', () => {
    const file = inputImage.files?.[0];
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      bgImage = img;
      resizeCanvas(img, getSelectedResolution());
      drawFrame(bgImage, cues, scrubTime, readStyleConfig(), readVizConfig());
      enableResolutionRadios(true);
      setStatus(`Image loaded: ${img.naturalWidth}×${img.naturalHeight}`);
      updateButtonStates();
    };
    img.onerror = () => {
      setStatus('Failed to load image.', 'error');
      URL.revokeObjectURL(url);
    };
    img.src = url;
    markInput(inputImage, 'valid');
  });

  inputAudio.addEventListener('change', () => {
    const file = inputAudio.files?.[0];
    if (!file) return;

    // Tear down any existing audio element
    if (currentAudioEl) {
      currentAudioEl.pause();
      currentAudioEl = null;
      PreviewPlayer.stop();
      AudioRouter.teardown();
      AudioVisualizer.teardown();
      isPlaying = false;
    }
    scrubTime = 0;
    cachedDuration = 0;

    if (audioURL) URL.revokeObjectURL(audioURL);
    audioURL = URL.createObjectURL(file);
    audioFileName = file.name.replace(/\.[^.]+$/, '');

    // Probe duration
    const probe = new Audio(audioURL);
    probe.addEventListener('loadedmetadata', () => {
      cachedDuration = isFinite(probe.duration) ? probe.duration : 0;
      updateProgress(scrubTime, cachedDuration);
    });

    setStatus(`Audio loaded: ${file.name}`);
    markInput(inputAudio, 'valid');
    updateButtonStates();
  });

  inputSRT.addEventListener('change', () => {
    const file = inputSRT.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      cues = parseSRT(text);
      if (cues.length === 0) {
        setStatus('SRT file appears empty or invalid.', 'error');
        markInput(inputSRT, 'invalid');
      } else {
        setStatus(`SRT loaded: ${cues.length} cue${cues.length !== 1 ? 's' : ''}`);
        markInput(inputSRT, 'valid');
      }
      updateButtonStates();
    };
    reader.readAsText(file);
  });
}

function bindResolutionRadios(): void {
  document.querySelectorAll<HTMLInputElement>('input[name="resolution"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (bgImage) {
        resizeCanvas(bgImage, parseInt(radio.value, 10) as Resolution);
        drawFrame(bgImage, cues, scrubTime, readStyleConfig(), readVizConfig());
      }
    });
  });
}

function bindRangeOutputs(): void {
  document.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(input => {
    const output = document.querySelector<HTMLOutputElement>(`output[for="${input.id}"]`);
    if (output) {
      input.addEventListener('input', () => { output.value = input.value; });
    }
  });
}

function bindEffectToggles(): void {
  const shadowCheck  = document.getElementById('fx-shadow')  as HTMLInputElement;
  const shadowOpts   = document.getElementById('shadow-opts') as HTMLElement;
  const outlineCheck = document.getElementById('fx-outline') as HTMLInputElement;
  const outlineOpts  = document.getElementById('outline-opts') as HTMLElement;
  const vizType      = document.getElementById('viz-type')   as HTMLSelectElement;
  const vizOpts      = document.getElementById('viz-opts')   as HTMLElement;

  shadowCheck.addEventListener('change', () => {
    shadowOpts.hidden = !shadowCheck.checked;
  });
  outlineCheck.addEventListener('change', () => {
    outlineOpts.hidden = !outlineCheck.checked;
  });
  vizType.addEventListener('change', () => {
    vizOpts.hidden = vizType.value === 'none';
  });
}

function bindStyleRefresh(): void {
  const controls = document.getElementById('controls')!;
  const refresh = () => {
    if (!isRecording && !isPlaying && bgImage) {
      drawFrame(bgImage, cues, scrubTime, readStyleConfig(), readVizConfig());
    }
  };
  controls.addEventListener('change', refresh);
  controls.addEventListener('input',  refresh);
}

function bindTimeline(): void {
  progressEl.addEventListener('click', (e) => {
    if (isRecording) return;
    if (cachedDuration <= 0) return;
    const rect = progressEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    scrubTime = ratio * cachedDuration;
    if (currentAudioEl) currentAudioEl.currentTime = scrubTime;
    updateProgress(scrubTime, cachedDuration);
    if (bgImage) drawFrame(bgImage, cues, scrubTime, readStyleConfig(), readVizConfig());
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getSelectedResolution(): Resolution {
  const checked = document.querySelector<HTMLInputElement>('input[name="resolution"]:checked');
  return (parseInt(checked?.value ?? '720', 10) as Resolution);
}

function enableResolutionRadios(enabled: boolean): void {
  document.querySelectorAll<HTMLInputElement>('input[name="resolution"]').forEach(r => {
    r.disabled = !enabled;
  });
}

function markInput(input: HTMLInputElement, state: 'valid' | 'invalid'): void {
  input.classList.toggle('valid',   state === 'valid');
  input.classList.toggle('invalid', state === 'invalid');
}

export function readStyleConfig(): StyleConfig {
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
  const checked = (id: string) => (document.getElementById(id) as HTMLInputElement).checked;

  return {
    fontFamily:   selectedFont,
    fontSize:     parseInt(val('style-size'), 10),
    color:        val('style-color'),
    bold:         checked('style-bold'),
    italic:       checked('style-italic'),
    shadow:       checked('fx-shadow'),
    shadowColor:  val('fx-shadow-color'),
    shadowBlur:   parseInt(val('fx-shadow-blur'), 10),
    outline:      checked('fx-outline'),
    outlineColor: val('fx-outline-color'),
    outlineWidth: parseInt(val('fx-outline-width'), 10),
    glow:         checked('fx-glow'),
    position:     (document.querySelector<HTMLInputElement>('input[name="position"]:checked')?.value ?? 'bottom') as Position,
    animation:    (document.getElementById('anim-type') as HTMLSelectElement).value as AnimationType,
  };
}

function readVizConfig(): VizConfig {
  return {
    type:     (document.getElementById('viz-type')     as HTMLSelectElement).value as VizType,
    position: (document.getElementById('viz-position') as HTMLSelectElement).value as VizPosition,
    color1:   (document.getElementById('viz-color1')   as HTMLInputElement).value,
    color2:   (document.getElementById('viz-color2')   as HTMLInputElement).value,
  };
}

function validate(): boolean {
  const inputImage = document.getElementById('input-image') as HTMLInputElement;
  const inputAudio = document.getElementById('input-audio') as HTMLInputElement;
  const inputSRT   = document.getElementById('input-srt')   as HTMLInputElement;
  let valid = true;

  if (!bgImage)          { markInput(inputImage, 'invalid'); valid = false; }
  if (!audioURL)         { markInput(inputAudio, 'invalid'); valid = false; }
  if (cues.length === 0) { markInput(inputSRT,   'invalid'); valid = false; }

  if (!valid) setStatus('Please load all three files first.', 'error');
  return valid;
}

function updateButtonStates(): void {
  const filesReady = !!bgImage && !!audioURL && cues.length > 0;
  btnPlay.disabled   = !filesReady || isPlaying || isRecording;
  btnStop.disabled   = !isPlaying && !isRecording;
  btnRecord.disabled = !filesReady || isPlaying || isRecording;
}

function setStatus(msg: string, type: 'info' | 'error' | 'success' = 'info'): void {
  statusEl.textContent = msg;
  statusEl.className = `status-${type}`;
}

function formatDisplayTime(s: number): string {
  if (!isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function updateProgress(current: number, total: number): void {
  const pct = total > 0 ? Math.min(100, (current / total) * 100) : 0;
  progressBar.style.width = `${pct}%`;
  timeCurrent.textContent = formatDisplayTime(current);
  timeTotal.textContent   = formatDisplayTime(total > 0 ? total : 0);
}

async function populateFonts(): Promise<void> {
  const btn   = document.getElementById('font-picker-btn')   as HTMLButtonElement;
  const label = document.getElementById('font-picker-label') as HTMLElement;
  const list  = document.getElementById('font-picker-list')  as HTMLElement;

  const fallbacks = [
    'Arial', 'Arial Black', 'Bookman Old Style', 'Comic Sans MS', 'Courier New',
    'Franklin Gothic Medium', 'Futura', 'Garamond', 'Georgia', 'Gill Sans',
    'Helvetica', 'Impact', 'Lucida Console', 'Lucida Grande', 'Monaco',
    'Palatino Linotype', 'Segoe UI', 'Tahoma', 'Times New Roman',
    'Trebuchet MS', 'Verdana',
  ];

  type QueryFonts = () => Promise<{ family: string }[]>;
  const queryFonts = ('queryLocalFonts' in window)
    ? (window as unknown as { queryLocalFonts: QueryFonts }).queryLocalFonts.bind(window)
    : null;

  let fonts: string[] = fallbacks;
  let systemLoaded = false;

  if (queryFonts) {
    try {
      const available = await queryFonts();
      const families = [...new Set(available.map(f => f.family))].sort();
      if (families.length > 0) { fonts = families; systemLoaded = true; }
    } catch { /* show load button below */ }
  }

  selectedFont = fonts.includes('Arial') ? 'Arial' : fonts[0];
  label.textContent = selectedFont;
  label.style.fontFamily = `"${selectedFont}"`;

  const buildList = (fontList: string[], showLoadBtn: boolean) => {
    const frag = document.createDocumentFragment();
    if (showLoadBtn) {
      const loadEl = document.createElement('div');
      loadEl.className = 'font-picker-load';
      loadEl.dataset.action = 'load';
      loadEl.textContent = '⟳ Load system fonts…';
      frag.appendChild(loadEl);
    }
    fontList.forEach(f => {
      const item = document.createElement('div');
      item.className = 'font-picker-item' + (f === selectedFont ? ' selected' : '');
      item.dataset.font = f;
      item.style.fontFamily = `"${f}"`;
      item.textContent = f;
      frag.appendChild(item);
    });
    list.innerHTML = '';
    list.appendChild(frag);
  };

  buildList(fonts, !!queryFonts && !systemLoaded);

  // Select a font
  const pick = (font: string) => {
    selectedFont = font;
    label.textContent = font;
    label.style.fontFamily = `"${font}"`;
    list.hidden = true;
    list.querySelectorAll<HTMLElement>('.font-picker-item').forEach(el => {
      el.classList.toggle('selected', el.dataset.font === font);
    });
    if (!isRecording && !isPlaying && bgImage) {
      drawFrame(bgImage, cues, scrubTime, readStyleConfig(), readVizConfig());
    }
  };

  list.addEventListener('click', e => {
    e.stopPropagation();
    const target = e.target as HTMLElement;

    // "Load system fonts" button — retry permission in user-gesture context
    const loadEl = target.closest<HTMLElement>('[data-action="load"]');
    if (loadEl && queryFonts) {
      loadEl.textContent = '⟳ Requesting access…';
      void queryFonts().then(available => {
        const families = [...new Set(available.map(f => f.family))].sort();
        if (families.length > 0) { fonts = families; buildList(fonts, false); }
      }).catch(() => {
        loadEl.textContent = '✗ Permission denied — allow in Chrome site settings';
      });
      return;
    }

    const item = target.closest<HTMLElement>('.font-picker-item');
    if (item?.dataset.font) pick(item.dataset.font);
  });

  // Toggle open / close
  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (list.hidden) {
      // Position list using fixed coords to escape the overflow:auto sidebar
      const rect = btn.getBoundingClientRect();
      list.style.top   = `${rect.bottom + 2}px`;
      list.style.left  = `${rect.left}px`;
      list.style.width = `${rect.width}px`;
      list.hidden = false;
      list.querySelector<HTMLElement>('.selected')?.scrollIntoView({ block: 'nearest' });
    } else {
      list.hidden = true;
    }
  });

  // Close only when interacting outside the picker
  document.addEventListener('click', (e) => {
    if (!btn.parentElement!.contains(e.target as Node)) list.hidden = true;
  });
  document.addEventListener('scroll', (e) => {
    if (!list.contains(e.target as Node) && e.target !== list) list.hidden = true;
  }, { capture: true });
}

// ── Play ──────────────────────────────────────────────────────────────────────

function onPlaybackEnded(): void {
  PreviewPlayer.stop();
  scrubTime = 0;
  isPlaying = false;
  AudioVisualizer.teardown();
  currentAudioEl = null;
  updateButtonStates();
  setStatus('Playback complete.');
  updateProgress(0, cachedDuration);
  if (bgImage) drawFrame(bgImage, cues, 0, readStyleConfig(), readVizConfig());
}

async function onPlayClick(): Promise<void> {
  if (!validate()) return;

  if (currentAudioEl === null) {
    const audioEl = new Audio(audioURL!);
    currentAudioEl = audioEl;
    // Use createMediaElementSource — works in Firefox; captureStream() is for recording only
    AudioVisualizer.setupFromElement(audioEl);
    audioEl.addEventListener('ended', onPlaybackEnded);
  }

  currentAudioEl.currentTime = scrubTime;

  isPlaying = true;
  updateButtonStates();
  setStatus('Playing…');

  const audioEl = currentAudioEl;
  try {
    await audioEl.play();
  } catch {
    isPlaying = false;
    currentAudioEl = null;
    AudioVisualizer.teardown();
    updateButtonStates();
    setStatus('Playback failed — check browser autoplay settings.', 'error');
    return;
  }

  PreviewPlayer.start(() => {
    if (!currentAudioEl) return;
    scrubTime = currentAudioEl.currentTime;
    drawFrame(bgImage!, cues, scrubTime, readStyleConfig(), readVizConfig());
    updateProgress(scrubTime, currentAudioEl.duration || cachedDuration);
  });
}

// ── Record ────────────────────────────────────────────────────────────────────

async function onRecordClick(): Promise<void> {
  if (isRecording || isPlaying) return;
  if (!validate()) return;

  // Tear down any existing preview audio element
  if (currentAudioEl) {
    currentAudioEl.pause();
    AudioRouter.teardown();
    AudioVisualizer.teardown();
    currentAudioEl = null;
  }

  const format = (document.getElementById('output-format') as HTMLSelectElement).value as 'webm' | 'mp4';

  isRecording = true;
  updateButtonStates();

  // ── Path A: offline render via WebCodecs (seekable output) ────────────────
  if (WebCodecsRecorder.isSupported()) {
    stopRecordingCallback = () => {
      WebCodecsRecorder.abort();
    };

    const blob = await WebCodecsRecorder.render({
      format,
      canvas,
      audioURL: audioURL!,
      bgImage,
      cues,
      style: readStyleConfig(),
      vizConfig: readVizConfig(),
      onProgress: (ratio, label) => {
        updateProgress(ratio * cachedDuration, cachedDuration);
        setStatus(label);
      },
    });

    isRecording = false;
    stopRecordingCallback = null;
    currentAudioEl = null;
    updateButtonStates();

    if (blob) {
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      Recorder.assembleAndDownload([blob], blob.type, `${audioFileName}.${ext}`);
      setStatus('Done! Your download has started.', 'success');
      updateProgress(cachedDuration, cachedDuration);
    } else {
      setStatus('Render cancelled or failed.', 'error');
    }
    return;
  }

  // ── Path B: real-time MediaRecorder fallback (non-seekable) ──────────────
  const mimeType = Recorder.getSupportedMimeType(format);
  if (!mimeType) {
    isRecording = false;
    updateButtonStates();
    setStatus(`Error: browser does not support ${format.toUpperCase()} recording.`, 'error');
    return;
  }
  const fileExt = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';

  setStatus('Setting up…');
  const style = readStyleConfig();
  const viz   = readVizConfig();
  const audioEl = new Audio(audioURL!);
  currentAudioEl = audioEl;

  const audioStream = AudioRouter.setup(audioEl);
  AudioVisualizer.setup(audioStream);
  const canvasStream = canvas.captureStream(30);
  const combined = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioStream.getAudioTracks(),
  ]);

  const chunks: Blob[] = [];
  Recorder.start(combined, mimeType, b => chunks.push(b));

  let rafId: number;
  async function cleanup(userStopped: boolean) {
    cancelAnimationFrame(rafId);
    setStatus('Finalising…');
    try { await Recorder.stop(); } catch { /* ignore */ }
    AudioVisualizer.teardown();
    AudioRouter.teardown();
    currentAudioEl = null;
    isRecording = false;
    stopRecordingCallback = null;
    updateButtonStates();
    if (!userStopped && chunks.length > 0) {
      Recorder.assembleAndDownload(chunks, mimeType, `${audioFileName}.${fileExt}`);
      setStatus('Done! Your download has started.', 'success');
      updateProgress(cachedDuration, cachedDuration);
    } else {
      setStatus(userStopped ? 'Recording stopped.' : 'Recording complete.');
    }
  }

  stopRecordingCallback = () => { audioEl.pause(); void cleanup(true); };
  audioEl.addEventListener('ended', () => void cleanup(false));

  try {
    await audioEl.play();
  } catch {
    void cleanup(true);
    setStatus('Recording failed — audio could not start.', 'error');
    return;
  }

  setStatus('Recording…');
  function loop() {
    drawFrame(bgImage!, cues, audioEl.currentTime, style, viz);
    updateProgress(audioEl.currentTime, audioEl.duration || cachedDuration || 1);
    rafId = requestAnimationFrame(loop);
  }
  rafId = requestAnimationFrame(loop);
}

// ── Stop ──────────────────────────────────────────────────────────────────────

function onStopClick(): void {
  if (isPlaying && currentAudioEl) {
    currentAudioEl.pause();
    scrubTime = currentAudioEl.currentTime;
    PreviewPlayer.stop();
    isPlaying = false;
    updateButtonStates();
    setStatus('Paused.');
    // Keep currentAudioEl alive for resume; keep AudioRouter/AudioVisualizer live
  }
  if (isRecording && stopRecordingCallback) {
    stopRecordingCallback();
  }
}
