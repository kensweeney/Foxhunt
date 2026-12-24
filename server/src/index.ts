import { readFileSync } from 'node:fs';
import { buildApp } from './app.js';
import { DATABASE_PATH, HOST, HTTPS_PORT, PORT } from './config.js';
import { openDatabase } from './db.js';
import { areaFromEnv } from './area.js';
import { AprsClient } from './aprs.js';
import { pruneReports, pruneStations, upsertStations } from './aprs-store.js';
import { parseRetention } from './retention.js';

const apiKey = process.env.FOXHUNT_API_KEY;
if (!apiKey) throw new Error('FOXHUNT_API_KEY must be set; writes require it');

const adminApiKey = process.env.FOXHUNT_ADMIN_API_KEY;
if (!adminApiKey) throw new Error('FOXHUNT_ADMIN_API_KEY must be set; admin changes require it');
if (adminApiKey === apiKey) throw new Error('FOXHUNT_ADMIN_API_KEY must differ from FOXHUNT_API_KEY');

// Optional area of interest for APRS: a Maidenhead centre and a radius in kilometres.
const areaOfInterest = areaFromEnv(process.env.FOXHUNT_CENTRE, process.env.FOXHUNT_RADIUS_KM);

// How long APRS stations and bearing reports are kept. APRS defaults to 30 minutes; reports default to forever.
const aprsRetentionMs = parseRetention(process.env.APRS_DATA_RETENTION, 'APRS_DATA_RETENTION', 30 * 60_000) as number;
const reportRetentionMs = parseRetention(process.env.FOXHUNT_DATA_RETENTION, 'FOXHUNT_DATA_RETENTION', null);

const certPath = process.env.TLS_CERT_PATH;
const keyPath = process.env.TLS_KEY_PATH;
if (Boolean(certPath) !== Boolean(keyPath)) {
  throw new Error('TLS_CERT_PATH and TLS_KEY_PATH must be set together');
}
const passphrase = process.env.TLS_KEY_PASSPHRASE;
const https =
  certPath && keyPath
    ? { cert: readFileSync(certPath), key: readFileSync(keyPath), passphrase }
    : null;

const db = openDatabase(DATABASE_PATH);

// APRS: collect stations in the area of interest, if one is set.
const aprs = new AprsClient((stations) => upsertStations(db, stations, new Date().toISOString()));
if (areaOfInterest) aprs.start(areaOfInterest);

// Drop data past its retention period at startup and then every five minutes.
function pruneOldData(): void {
  const now = Date.now();
  pruneStations(db, new Date(now - aprsRetentionMs).toISOString());
  if (reportRetentionMs !== null) pruneReports(db, new Date(now - reportRetentionMs).toISOString());
}
pruneOldData();
const pruneTimer = setInterval(pruneOldData, 5 * 60_000);

const options = {
  logger: true,
  apiKey,
  adminApiKey,
  areaOfInterest,
  aprsRetentionMs,
  aprsStatus: () => ({ enabled: Boolean(areaOfInterest), connected: aprs.isConnected }),
};

// Plain HTTP on PORT for the desktop app and local use; HTTPS on HTTPS_PORT for phones, when TLS is configured.
const httpApp = buildApp(db, options);
const httpsApp = https ? buildApp(db, { ...options, https }) : null;

const shutdown = async (): Promise<void> => {
  clearInterval(pruneTimer);
  aprs.stop();
  await Promise.all([httpApp.close(), httpsApp?.close()]);
  db.close();
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

await httpApp.listen({ host: HOST, port: PORT });
await httpsApp?.listen({ host: HOST, port: HTTPS_PORT });
