import { connect, type Socket } from 'node:net';
import { parseAprsLine } from './aprs-parser';
import type { AprsArea, AprsStation } from '../shared/aprs';

const APRS_IS_HOST = 'rotate.aprs2.net';
const APRS_IS_PORT = 14580;
const SOFTWARE = 'map-desktop 0.1.0';
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;
const KEEPALIVE_MS = 3 * 60_000;
const FLUSH_MS = 1_000;

interface Session {
  callSign: string;
  area: AprsArea;
}

function filterFor(area: AprsArea): string {
  return `a/${area.north.toFixed(4)}/${area.west.toFixed(4)}/${area.south.toFixed(4)}/${area.east.toFixed(4)}`;
}

export class AprsClient {
  private readonly onStations: (stations: AprsStation[]) => void;
  private session: Session | null = null;
  private socket: Socket | null = null;
  private connected = false;
  private partial = '';
  private pending: AprsStation[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private keepaliveTimer: NodeJS.Timeout | null = null;
  private retryDelay = RETRY_MIN_MS;

  constructor(onStations: (stations: AprsStation[]) => void) {
    this.onStations = onStations;
  }

  start(callSign: string, area: AprsArea): void {
    this.stop();
    this.retryDelay = RETRY_MIN_MS;
    this.session = { callSign, area };
    this.open();
  }

  setArea(area: AprsArea): void {
    if (!this.session) return;
    this.session.area = area;
    if (this.connected) this.write(`#filter ${filterFor(area)}`);
  }

  stop(): void {
    this.session = null;
    this.closeSocket();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.retryTimer = null;
    this.flushTimer = null;
    this.pending = [];
  }

  private open(): void {
    if (!this.session) return;
    this.closeSocket();

    const socket = connect({ host: APRS_IS_HOST, port: APRS_IS_PORT });
    this.socket = socket;
    socket.setEncoding('utf8');

    socket.on('connect', () => {
      if (socket !== this.socket || !this.session) return;
      this.connected = true;
      this.retryDelay = RETRY_MIN_MS;
      this.write(
        `user ${this.session.callSign} pass -1 vers ${SOFTWARE} filter ${filterFor(this.session.area)}`,
      );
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
    if (!this.session || this.retryTimer) return;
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
