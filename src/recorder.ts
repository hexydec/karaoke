let recorder: MediaRecorder | null = null;

export function getSupportedMimeType(format: 'webm' | 'mp4' = 'webm'): string {
  const mp4Types = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=avc1',
    'video/mp4',
  ];
  const webmTypes = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  return (format === 'mp4' ? mp4Types : webmTypes).find(t => MediaRecorder.isTypeSupported(t)) ?? '';
}

export function start(
  stream: MediaStream,
  mimeType: string,
  onChunk: (b: Blob) => void,
): void {
  recorder = new MediaRecorder(stream, { mimeType });
  recorder.addEventListener('dataavailable', e => {
    if (e.data.size > 0) onChunk(e.data);
  });
  recorder.start(100);
}

export function stop(): Promise<void> {
  return new Promise(resolve => {
    if (!recorder || recorder.state === 'inactive') { recorder = null; resolve(); return; }
    recorder.addEventListener('stop', () => { recorder = null; resolve(); }, { once: true });
    try {
      recorder.stop();
    } catch {
      recorder = null;
      resolve();
    }
    setTimeout(() => { recorder = null; resolve(); }, 4000);
  });
}

export function assembleAndDownload(chunks: Blob[], mimeType: string, filename: string): void {
  const blob = new Blob(chunks, { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
