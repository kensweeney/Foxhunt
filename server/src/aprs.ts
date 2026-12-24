import { connect, type Socket } from 'node:net';
import { parseAprsLine, type AprsStation } from './aprs-parser.js';
import type { AreaOfInterest } from './area.js';

const APRS_IS_HOST = 'rotate.aprs2.net';
const APRS_IS_PORT = 14580;
const SOFTWARE = 'foxhunt-server 0.1.0';
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;
const KEEPALIVE_MS = 3 * 60_000;
const FLUSH_MS = 1_000;

export interface AprsClientOptions {
  // Overridden in tests, which connect to a local server.
  host?: string;
  port?: number;
  // The receive-only login. APRS-IS accepts a placeholder call sign with passcode -1.
  callSign?: string;
}

// Receive-only APRS-IS client. Connects with a range filter around the area of interest and reconnects with backoff.
export class AprsClient {
  private readonly host: string;
  private readonly port: number;
  private readonly callSign: string;
  private area: AreaOfInterest | null = null;
  private socket: Socket | null = null;
  private connected = false;
  private partial = '';
  private pending: AprsStation[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private keepaliveTimer: NodeJS.Timeout | null = null;
  private retryDelay = RETRY_MIN_MS;

  constructor(
    private readonly onStations: (stations: AprsStation[]) => void,
    options: AprsClientOptions = {},
  ) {
    this.host = options.host ?? APRS_IS_HOST;
    this.port = options.port ?? APRS_IS_PORT;
    this.callSign = options.callSign ?? 'N0CALL';
  }

  get isConnected(): boolean {
    return this.connected;
  }

  start(area: AreaOfInterest): void {
    this.stop();
    this.area = area;
    this.retryDelay = RETRY_MIN_MS;
    this.open();
  }

  stop(): void {
    this.area = null;
    this.closeSocket();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.retryTimer = null;
    this.flushTimer = null;
    this.pending = [];
  }

  private open(): void {
    if (!this.area) return;
    this.closeSocket();

    const area = this.area;
    const socket = connect({ host: this.host, port: this.port });
    this.socket = socket;
    socket.setEncoding('utf8');

    socket.on('connect', () => {
      if (socket !== this.socket) return;
      this.connected = true;
      this.retryDelay = RETRY_MIN_MS;
      this.write(`user ${this.callSign} pass -1 vers ${SOFTWARE} filter ${rangeFilter(area)}`);
      this.keepaliveTimer = setInterval(() => this.write('#keepalive'), KEEPALIVE_MS);
    });

    socket.on('data', (chunk: Buffer | string) => {
      if (socket === this.socket) this.onData(String(chunk));
    });

    socket.on('error', (error) => {
      console.warn(`APRS-IS: ${error.message}`);
    });

    socket.on('close', () => {
      if (socket !== this.socket) return;
      this.closeSocket();
      this.scheduleRetry();
    });
  }

  private scheduleRetry(): void {
    if (!this.area || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
  }

  private closeSocket(): void {
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    this.partial = '';
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    socket?.destroy();
  }

  private write(line: string): void {
    this.socket?.write(`${line}\r\n`);
  }

  private onData(chunk: string): void {
    const lines = (this.partial + chunk).split('\n');
    this.partial = lines.pop() ?? '';

    for (const raw of lines) {
      const line = raw.trim();
      if (line === '' || line.startsWith('#')) continue;
      const station = parseAprsLine(line);
      if (station) this.pending.push(station);
    }

    if (this.pending.length > 0 && !this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), FLUSH_MS);
    }
  }

  private flush(): void {
    this.flushTimer = null;
    const batch = this.pending;
    this.pending = [];
    this.onStations(batch);
  }
}

// APRS-IS range filter: stations within the radius of the centre, in kilometres.
export function rangeFilter(area: AreaOfInterest): string {
  return `r/${area.centre.lat.toFixed(4)}/${area.centre.lon.toFixed(4)}/${area.radiusKm}`;
}
