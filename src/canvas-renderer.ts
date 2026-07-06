import type { Cue, StyleConfig, AnimationState, Position, Resolution, CanvasSize, VizConfig } from './types';
import { getAnimationState } from './animation-calc';
import * as AudioVisualizer from './audio-visualizer';

let canvas: HTMLCanvasElement;
let ctx: CanvasRenderingContext2D;

const MARGIN = 80;

// ── Particle system ───────────────────────────────────────────────────────────

interface Particle { x: number; y: number; vx: number; vy: number; life: number; size: number; }
const _particles: Particle[] = Array.from({ length: 80 }, () =>
  ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, size: 2 })
);

// ── Public API ────────────────────────────────────────────────────────────────

export function init(el: HTMLCanvasElement): void {
  canvas = el;
  ctx = canvas.getContext('2d')!;
}

export function resize(img: HTMLImageElement, resolution: Resolution): CanvasSize {
  const height = resolution;
  const rawWidth = Math.round(height * (img.naturalWidth / img.naturalHeight));
  const width = rawWidth % 2 === 0 ? rawWidth : rawWidth + 1;
  canvas.width = width;
  canvas.height = height;
  return { width, height };
}

export function drawFrame(
  bgImage: HTMLImageElement | null,
  cues: Cue[],
  currentTime: number,
  style: StyleConfig,
  vizConfig?: VizConfig,
): void {
  drawBackground(bgImage);

  if (vizConfig && vizConfig.type !== 'none' && vizConfig.position === 'behind') {
    drawVisuals(vizConfig);
  }

  const activeCues = getActiveCues(cues, currentTime);
  for (const cue of activeCues) {
    const totalChars = cue.lines.reduce((n, l) => n + l.length, 0);
    const animState = getAnimationState(cue, currentTime, style.animation, totalChars);
    drawCue(cue, style, animState);
  }

  if (vizConfig && vizConfig.type !== 'none' && vizConfig.position !== 'behind') {
    drawVisuals(vizConfig);
  }
}

export function drawPlaceholder(): void {
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#444';
  ctx.font = '26px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Load files to begin', canvas.width / 2, canvas.height / 2);
}

// ── Background ────────────────────────────────────────────────────────────────

function drawBackground(img: HTMLImageElement | null): void {
  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (!img) return;

  const imgAspect = img.naturalWidth / img.naturalHeight;
  const canvasAspect = W / H;
  let drawW: number, drawH: number, offsetX: number, offsetY: number;

  if (imgAspect > canvasAspect) {
    drawH = H;
    drawW = drawH * imgAspect;
    offsetX = (W - drawW) / 2;
    offsetY = 0;
  } else {
    drawW = W;
    drawH = drawW / imgAspect;
    offsetX = 0;
    offsetY = (H - drawH) / 2;
  }
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

// ── Cue text ──────────────────────────────────────────────────────────────────

function getActiveCues(cues: Cue[], currentTime: number): Cue[] {
  return cues.filter(c => currentTime >= c.start && currentTime < c.end);
}

function buildFontString(style: StyleConfig): string {
  const parts: string[] = [];
  if (style.italic) parts.push('italic');
  if (style.bold) parts.push('bold');
  parts.push(`${style.fontSize}px`);
  parts.push(style.fontFamily);
  return parts.join(' ');
}

function measureAndWrapLines(lines: string[], maxWidth: number): string[] {
  const result: string[] = [];
  for (const line of lines) {
    if (ctx.measureText(line).width <= maxWidth) {
      result.push(line);
      continue;
    }
    const words = line.split(' ');
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

function getBaselineY(lineCount: number, lineHeight: number, position: Position): number {
  const totalHeight = lineCount * lineHeight;
  if (position === 'top') return MARGIN;
  if (position === 'middle') return (canvas.height - totalHeight) / 2;
  return canvas.height - totalHeight - MARGIN;
}

function drawCue(cue: Cue, style: StyleConfig, animState: AnimationState): void {
  const W = canvas.width;
  const maxWidth = W * 0.88;
  const lineHeight = style.fontSize * 1.35;

  ctx.save();

  ctx.font = buildFontString(style);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  const wrappedLines = measureAndWrapLines(cue.lines, maxWidth);
  const lineCount = wrappedLines.length;
  const baseY = getBaselineY(lineCount, lineHeight, style.position);
  const cx = W / 2;
  const cy = baseY + (lineCount * lineHeight) / 2;

  ctx.globalAlpha = Math.max(0, Math.min(1, animState.opacity));

  if (animState.scale !== 1) {
    ctx.translate(cx, cy);
    ctx.scale(animState.scale, animState.scale);
    ctx.translate(-cx, -cy);
  }

  let revealChars = animState.revealChars;

  for (let i = 0; i < wrappedLines.length; i++) {
    if (revealChars <= 0) break;

    const line = wrappedLines[i];
    let displayText: string;

    if (revealChars >= line.length) {
      displayText = line;
      revealChars -= line.length;
    } else {
      displayText = line.slice(0, revealChars);
      revealChars = 0;
    }

    const y = baseY + i * lineHeight + animState.offsetY;

    if (style.glow) {
      ctx.shadowColor = style.color;
      ctx.shadowBlur = 20;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    } else if (style.shadow) {
      ctx.shadowColor = style.shadowColor;
      ctx.shadowBlur = style.shadowBlur;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;
    } else {
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }

    if (style.outline) {
      ctx.strokeStyle = style.outlineColor;
      ctx.lineWidth = style.outlineWidth * 2;
      ctx.lineJoin = 'round';
      ctx.strokeText(displayText, cx, y);
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }

    ctx.fillStyle = style.color;
    ctx.fillText(displayText, cx, y);
  }

  ctx.restore();
}

// ── Visual effects ────────────────────────────────────────────────────────────

function drawVisuals(vizConfig: VizConfig): void {
  const W = canvas.width;
  const H = canvas.height;
  const freqData = AudioVisualizer.getFreqData();
  const energy = AudioVisualizer.getEnergy();
  const atTop    = vizConfig.position === 'top';
  const atBehind = vizConfig.position === 'behind';

  ctx.save();

  switch (vizConfig.type) {

    case 'bars': {
      // Use only the lower half of the spectrum — upper bins carry near-zero energy
      // for typical audio and would leave the right side of the canvas empty.
      const bins = Math.min(Math.ceil(freqData.length / 2), freqData.length);
      if (bins === 0) break;
      const maxBarH = H * (atBehind ? 0.4 : 0.18);
      const barW = W / bins;
      ctx.globalAlpha = atBehind ? 0.45 : 0.8;
      for (let i = 0; i < bins; i++) {
        const h = (freqData[i] / 255) * maxBarH;
        if (h < 1) continue;
        const t = bins > 1 ? i / (bins - 1) : 0;
        ctx.fillStyle = lerpColor(vizConfig.color1, vizConfig.color2, t);
        const x = i * barW;
        const y = atTop ? 0 : (atBehind ? (H - h) / 2 : H - h);
        ctx.fillRect(x, y, Math.max(1, barW - 1), h);
      }
      break;
    }

    case 'waveform': {
      if (freqData.length < 2) break;
      const cy = atTop ? H * 0.1 : (atBehind ? H / 2 : H * 0.9);
      const amplitude = H * (atBehind ? 0.25 : 0.07);
      ctx.strokeStyle = vizConfig.color1;
      ctx.lineWidth = atBehind ? 2 : 1.5;
      ctx.globalAlpha = atBehind ? 0.45 : 0.85;
      ctx.beginPath();
      for (let i = 0; i < freqData.length; i++) {
        const x = (i / (freqData.length - 1)) * W;
        const v = (freqData[i] / 255 - 0.5) * amplitude * 2;
        if (i === 0) ctx.moveTo(x, cy + v);
        else ctx.lineTo(x, cy + v);
      }
      ctx.stroke();
      break;
    }

    case 'pulse': {
      const cx = W / 2;
      const cy = atTop ? H * 0.1 : (atBehind ? H / 2 : H * 0.9);
      const baseR = Math.min(W, H) * (atBehind ? 0.18 : 0.06);
      const r = baseR + energy * baseR * 4;
      if (r < 1) break;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, vizConfig.color1);
      grad.addColorStop(1, hexToRgba(vizConfig.color2, 0));
      ctx.globalAlpha = 0.25 + energy * 0.55;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      break;
    }

    case 'particles': {
      const spawnY = atTop ? H * 0.1 : (atBehind ? H / 2 : H * 0.9);
      const spawnCount = Math.floor(energy * 6);
      let spawned = 0;
      for (let i = 0; i < _particles.length; i++) {
        const p = _particles[i];
        if (p.life <= 0 && spawned < spawnCount) {
          p.x = Math.random() * W;
          p.y = spawnY;
          p.vx = (Math.random() - 0.5) * 3;
          p.vy = (atTop ? 1 : -1) * (1 + Math.random() * 3);
          p.life = 0.6 + Math.random() * 0.4;
          p.size = 2 + Math.random() * 4;
          spawned++;
        }
        if (p.life > 0) {
          p.x += p.vx;
          p.y += p.vy;
          p.life -= 0.018;
          const t = Math.max(0, p.life);
          ctx.globalAlpha = t;
          ctx.fillStyle = lerpColor(vizConfig.color1, vizConfig.color2, 1 - t);
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(0.5, p.size * t), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
  }

  ctx.restore();
}

// ── Colour helpers ────────────────────────────────────────────────────────────

function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ];
}

function lerpColor(c1: string, c2: string, t: number): string {
  const [r1, g1, b1] = parseHex(c1);
  const [r2, g2, b2] = parseHex(c2);
  return `rgb(${Math.round(r1 + (r2 - r1) * t)},${Math.round(g1 + (g2 - g1) * t)},${Math.round(b1 + (b2 - b1) * t)})`;
}

function hexToRgba(hex: string, a: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${a})`;
}
