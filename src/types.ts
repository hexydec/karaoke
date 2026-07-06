export interface Cue {
  id: number;
  start: number;
  end: number;
  lines: string[];
}

export type Position = 'top' | 'middle' | 'bottom';
export type AnimationType = 'none' | 'fadeIn' | 'slideUp' | 'slideDown' | 'zoomIn' | 'typewriter';
export type Resolution = 720 | 1080;
export type VizType = 'none' | 'bars' | 'waveform' | 'pulse' | 'particles';
export type VizPosition = 'top' | 'bottom' | 'behind';

export interface StyleConfig {
  fontFamily: string;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  shadow: boolean;
  shadowColor: string;
  shadowBlur: number;
  outline: boolean;
  outlineColor: string;
  outlineWidth: number;
  glow: boolean;
  position: Position;
  animation: AnimationType;
}

export interface VizConfig {
  type: VizType;
  position: VizPosition;
  color1: string;
  color2: string;
}

export interface AnimationState {
  opacity: number;
  offsetY: number;
  scale: number;
  revealChars: number;
}

export interface CanvasSize {
  width: number;
  height: number;
}
