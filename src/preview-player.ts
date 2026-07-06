let rafId: number | null = null;

export function start(onFrame: () => void): void {
  stop();
  function loop() { onFrame(); rafId = requestAnimationFrame(loop); }
  rafId = requestAnimationFrame(loop);
}

export function stop(): void {
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
}
