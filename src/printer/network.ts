/**
 * Network printing through a self-hosted webPrint server (server/index.mjs),
 * which forwards the printer data to a CUPS queue.
 *
 * The app finds the server by asking for ./api/printer on the same address it
 * was loaded from. On GitHub Pages (or any static host) there is no such API,
 * so the app stays in USB mode.
 */
import type { Output } from '../print/printJob';

export interface NetworkPrinter {
  name: string;
  description: string;
  /** 'offline': a USB printer that is switched off or unplugged (jobs wait in the queue). */
  state: 'idle' | 'printing' | 'stopped' | 'offline' | 'unknown';
  /** Whether the server sees the printer on USB; null when it can't tell. */
  connected?: boolean | null;
  accepting: boolean;
  queued: number;
  message: string;
}

/** Returns the server's printer, or null when the app isn't served by a webPrint server. */
export async function fetchNetworkPrinter(signal?: AbortSignal): Promise<NetworkPrinter | null> {
  try {
    const res = await fetch('./api/printer', { cache: 'no-store', signal });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return null;
    const p = (await res.json()) as NetworkPrinter;
    return p && typeof p.name === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** Uploads one finished job (raw printer data) to the server's print queue. */
export async function submitNetworkJob(data: Blob, title: string, signal?: AbortSignal): Promise<string | null> {
  const res = await fetch(`./api/jobs?title=${encodeURIComponent(title)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/vnd.hp-pcl' },
    body: data,
    signal,
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok) throw new Error(body.error || `The print server answered ${res.status}.`);
  return body.id ?? null;
}

/**
 * Output that collects one pass of printer data and sends it to the print
 * server as a single job when the pass ends (see Output.end).
 */
export class NetworkOutput implements Output {
  private parts: Uint8Array<ArrayBuffer>[] = [];
  constructor(
    private readonly title: (pass: number) => string,
    private readonly signal?: AbortSignal,
  ) {}
  private pass = 0;
  async write(data: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new DOMException('Printing cancelled', 'AbortError');
    this.parts.push(data);
  }
  async end(): Promise<void> {
    const blob = new Blob(this.parts, { type: 'application/vnd.hp-pcl' });
    this.parts = [];
    await submitNetworkJob(blob, this.title(this.pass++), this.signal);
  }
}
