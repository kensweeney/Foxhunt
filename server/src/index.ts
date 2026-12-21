import { readFileSync } from 'node:fs';
import { buildApp } from './app.js';
import { DATABASE_PATH, HOST, HTTPS_PORT, PORT } from './config.js';
import { openDatabase } from './db.js';

const apiKey = process.env.FOXHUNT_API_KEY;
if (!apiKey) throw new Error('FOXHUNT_API_KEY must be set; writes require it');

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
// Plain HTTP on PORT for the desktop app and local use; HTTPS on HTTPS_PORT for phones, when TLS is configured.
const httpApp = buildApp(db, { logger: true, apiKey });
const httpsApp = https ? buildApp(db, { logger: true, apiKey, https }) : null;

const shutdown = async (): Promise<void> => {
  await Promise.all([httpApp.close(), httpsApp?.close()]);
  db.close();
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

await httpApp.listen({ host: HOST, port: PORT });
await httpsApp?.listen({ host: HOST, port: HTTPS_PORT });
