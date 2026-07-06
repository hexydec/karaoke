import type { Cue } from './types';
import { parseSRT } from './srt-parser';

// ── Module state ──────────────────────────────────────────────────────────────

let _lines: string[] = [];              // one entry per tappable unit (may contain \n for multi-line cues)
let _timestamps: number[] = [];         // grows as lines are tapped / auto-advanced
let _existingTimestamps: number[] = []; // from pre-loaded SRT — drives auto-advance
let _audioEl: HTMLAudioElement | null = null;
let _audioURL: string | null = null;
let _audioFileName = 'audio';
let _rafId: number | null = null;
let _onComplete: ((cues: Cue[]) => void) | null = null;
let _keyHandler: ((e: KeyboardEvent) => void) | null = null;

// ── Public API ────────────────────────────────────────────────────────────────

export function open(
  audioURL: string | null,
  existingCues: Cue[],
  onComplete: (cues: Cue[]) => void,
  audioFileName = 'audio',
): void {
  _audioURL = audioURL;
  _audioFileName = audioFileName;
  _onComplete = onComplete;
  _lines = [];
  _timestamps = [];
  _existingTimestamps = [];

  showStep('paste');
  (document.getElementById('tap-overlay') as HTMLElement).hidden = false;

  const lyricsInput  = document.getElementById('tap-lyrics-input')       as HTMLTextAreaElement;
  const parseInfo    = document.getElementById('tap-parse-info')         as HTMLElement;
  const startBtn     = document.getElementById('tap-btn-start')          as HTMLButtonElement;
  const savePasteBtn = document.getElementById('tap-btn-save-paste-srt') as HTMLButtonElement;

  // Pre-populate with existing cues in SRT format so timings are visible and editable
  lyricsInput.value = existingCues.length > 0 ? generateSRT(existingCues) : '';

  const refresh = () => updateLyricsPreview(lyricsInput.value, parseInfo, startBtn, savePasteBtn);
  lyricsInput.oninput = refresh;
  refresh();

  savePasteBtn.onclick = () => {
    saveSRT(lyricsInput.value);
  };

  startBtn.onclick = () => {
    if (!_audioURL || _lines.length === 0) return;
    _audioEl = new Audio(_audioURL);
    _timestamps = [];
    beginTapping();
  };

  (document.getElementById('tap-btn-cancel') as HTMLButtonElement).onclick = close;
}

export function close(): void {
  stopPlayback();
  (document.getElementById('tap-overlay') as HTMLElement).hidden = true;
  _onComplete = null;
  _lines = [];
  _timestamps = [];
  _existingTimestamps = [];
  _audioURL = null;
  _audioFileName = 'audio';
}

// ── Step navigation ───────────────────────────────────────────────────────────

function showStep(step: 'paste' | 'timing' | 'done'): void {
  (document.getElementById('tap-paste-step')  as HTMLElement).hidden = step !== 'paste';
  (document.getElementById('tap-timing-step') as HTMLElement).hidden = step !== 'timing';
  (document.getElementById('tap-done-step')   as HTMLElement).hidden = step !== 'done';
}

// ── Paste step ────────────────────────────────────────────────────────────────

function updateLyricsPreview(
  text: string,
  infoEl: HTMLElement,
  startBtn: HTMLButtonElement,
  savePasteBtn: HTMLButtonElement,
): void {
  const parsed = detectAndParseInput(text);
  _lines = parsed.lines;
  _existingTimestamps = parsed.timestamps ?? [];

  const hasAudio = _audioURL !== null;
  const hasSRT   = parsed.timestamps !== null;

  savePasteBtn.disabled = !hasSRT;

  if (_lines.length > 0) {
    const timingNote = hasSRT ? ' with timings' : '';
    const audioNote  = hasAudio ? '' : ' — load audio first';
    infoEl.textContent = `${_lines.length} line${_lines.length !== 1 ? 's' : ''}${timingNote} ready${audioNote}`;
    infoEl.className = hasAudio ? 'tap-info-ok' : 'tap-info-warn';
    startBtn.disabled = !hasAudio;
  } else if (text.trim()) {
    infoEl.textContent = 'No lines found — all lines may be section markers';
    infoEl.className = 'tap-info-err';
    startBtn.disabled = true;
  } else {
    infoEl.textContent = '';
    startBtn.disabled = true;
  }
}

// ── Tapping ───────────────────────────────────────────────────────────────────

function beginTapping(): void {
  showStep('timing');
  renderLines();
  updateProgress();

  if (_audioEl) {
    _audioEl.currentTime = 0;
    void _audioEl.play();
  }

  const timerEl = document.getElementById('tap-timer-display') as HTMLElement;

  function timerLoop() {
    const t = _audioEl?.currentTime ?? 0;
    timerEl.textContent = formatTime(t);

    // Auto-advance when audio reaches the pre-existing timestamp for the current line
    const idx = _timestamps.length;
    if (idx < _lines.length && idx < _existingTimestamps.length && t >= _existingTimestamps[idx]) {
      _timestamps.push(_existingTimestamps[idx]);
      renderLines();
      updateProgress();
      if (_timestamps.length === _lines.length) {
        setTimeout(() => { stopPlayback(); showDone(); }, 350);
        return;
      }
    }

    _rafId = requestAnimationFrame(timerLoop);
  }
  _rafId = requestAnimationFrame(timerLoop);

  _keyHandler = (e: KeyboardEvent) => {
    if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) {
      e.preventDefault();
      tap();
    }
  };
  document.addEventListener('keydown', _keyHandler);

  (document.getElementById('tap-btn-hit')           as HTMLButtonElement).onclick = tap;
  (document.getElementById('tap-btn-undo')          as HTMLButtonElement).onclick = undoLast;
  (document.getElementById('tap-btn-cancel-timing') as HTMLButtonElement).onclick = () => {
    stopPlayback();
    _timestamps = [];
    showStep('paste');
  };
}

function tap(): void {
  const idx = _timestamps.length;
  if (idx >= _lines.length) return;

  _timestamps.push(_audioEl?.currentTime ?? 0);
  renderLines();
  updateProgress();

  if (_timestamps.length === _lines.length) {
    setTimeout(() => { stopPlayback(); showDone(); }, 350);
  }
}

function undoLast(): void {
  if (_timestamps.length === 0) return;
  _timestamps.pop();
  renderLines();
  updateProgress();
}

// ── Render ────────────────────────────────────────────────────────────────────

function renderLines(): void {
  const container = document.getElementById('tap-lines-display') as HTMLElement;
  const done = _timestamps.length;
  container.innerHTML = '';

  _lines.forEach((line, i) => {
    const div = document.createElement('div');
    div.className = 'tap-line';

    const addTs = (cls: string, time: number) => {
      const ts = document.createElement('span');
      ts.className = cls;
      ts.textContent = formatTime(time);
      div.appendChild(ts);
    };
    const addText = (t: string) => {
      const span = document.createElement('span');
      span.textContent = t;
      div.appendChild(span);
    };

    if (i < done) {
      div.classList.add('tap-line--done');
      addTs('tap-line-ts', _timestamps[i]);
      addText(line);
    } else if (i === done) {
      div.classList.add('tap-line--current');
      if (_existingTimestamps[i] !== undefined) addTs('tap-line-auto-ts', _existingTimestamps[i]);
      addText(line);
    } else {
      div.classList.add('tap-line--upcoming');
      if (_existingTimestamps[i] !== undefined) addTs('tap-line-ts', _existingTimestamps[i]);
      addText(line);
    }

    container.appendChild(div);
  });

  container.querySelector<HTMLElement>('.tap-line--current')
    ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function updateProgress(): void {
  const next = Math.min(_timestamps.length + 1, _lines.length);
  (document.getElementById('tap-progress-text') as HTMLElement).textContent =
    `Line ${next} of ${_lines.length}`;
}

// ── Done ──────────────────────────────────────────────────────────────────────

function showDone(): void {
  showStep('done');

  const title     = document.getElementById('tap-done-title')      as HTMLElement;
  const srtEditor = document.getElementById('tap-srt-editor')      as HTMLTextAreaElement;
  const srtError  = document.getElementById('tap-srt-parse-error') as HTMLElement;

  title.textContent = `✓ ${_lines.length} line${_lines.length !== 1 ? 's' : ''} timed`;
  srtEditor.value = generateSRT(generateCues());
  srtError.hidden = true;

  (document.getElementById('tap-btn-redo-timing') as HTMLButtonElement).onclick = () => {
    _timestamps = [];
    _audioEl = _audioURL ? new Audio(_audioURL) : null;
    beginTapping();
  };

  (document.getElementById('tap-btn-save-srt') as HTMLButtonElement).onclick = () => {
    saveSRT(srtEditor.value);
  };

  (document.getElementById('tap-btn-apply') as HTMLButtonElement).onclick = () => {
    const cues = parseSRT(srtEditor.value);
    if (cues.length === 0) {
      srtError.textContent = 'Could not parse SRT — check the format and try again.';
      srtError.hidden = false;
      return;
    }
    srtError.hidden = true;
    _onComplete?.(cues);
    close();
  };
}

// ── Cleanup ───────────────────────────────────────────────────────────────────

function stopPlayback(): void {
  if (_rafId !== null) { cancelAnimationFrame(_rafId); _rafId = null; }
  if (_keyHandler) { document.removeEventListener('keydown', _keyHandler); _keyHandler = null; }
  if (_audioEl) { _audioEl.pause(); _audioEl = null; }
}

// ── Data helpers ──────────────────────────────────────────────────────────────

function cueTimeout(line: string): number {
  const words    = line.trim().split(/\s+/).filter(Boolean).length;
  const commas   = (line.match(/,/g)     ?? []).length;
  const ellipses = (line.match(/\.\.\./g) ?? []).length;
  const t = words * 0.45 + commas * 0.25 + ellipses * 0.5 + 0.8;
  return Math.min(Math.max(t, 1.5), 8);
}

function generateCues(): Cue[] {
  return _lines.map((line, i) => ({
    id: i + 1,
    start: _timestamps[i],
    end: i < _timestamps.length - 1
      ? Math.min(_timestamps[i] + cueTimeout(line), _timestamps[i + 1] - 0.05)
      : _timestamps[i] + cueTimeout(line),
    lines: line.split('\n').filter(l => l.length > 0),
  }));
}

function generateSRT(cues: Cue[]): string {
  return cues.map((c, i) =>
    `${i + 1}\n${formatSRTTimestamp(c.start)} --> ${formatSRTTimestamp(c.end)}\n${c.lines.join('\n')}`
  ).join('\n\n');
}

function detectAndParseInput(text: string): { lines: string[], timestamps: number[] | null } {
  if (/\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(text)) {
    const cues = parseSRT(text);
    return {
      lines: cues.map(c => c.lines.join('\n')),
      timestamps: cues.map(c => c.start),
    };
  }
  return { lines: parseLines(text), timestamps: null };
}

function parseLines(text: string): string[] {
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0 && !/^\[.*\]$/.test(l));
}

function saveSRT(content: string): void {
  const blob = new Blob([content], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${_audioFileName}.srt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function formatSRTTimestamp(seconds: number): string {
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${p2(h)}:${p2(m)}:${p2(s)},${p3(ms)}`;
}

function p2(n: number): string { return String(n).padStart(2, '0'); }
function p3(n: number): string { return String(n).padStart(3, '0'); }
