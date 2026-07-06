interface AudioGraph {
  ctx: AudioContext;
  dest: MediaStreamAudioDestinationNode;
}

let graph: AudioGraph | null = null;

export function setup(audioEl: HTMLAudioElement): MediaStream {
  teardown();
  const ctx = new AudioContext();
  const source = ctx.createMediaElementSource(audioEl);
  const gain = ctx.createGain();
  const dest = ctx.createMediaStreamDestination();
  source.connect(gain);
  gain.connect(ctx.destination);
  gain.connect(dest);
  graph = { ctx, dest };
  ctx.addEventListener('statechange', () => {
    if (ctx.state === 'suspended') void ctx.resume();
  });
  if (ctx.state === 'suspended') void ctx.resume();
  return dest.stream;
}

export function teardown(): void {
  if (graph) { void graph.ctx.close(); graph = null; }
}
