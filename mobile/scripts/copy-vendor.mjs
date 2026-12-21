import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../node_modules/maplibre-gl/dist/', import.meta.url));
const vendor = fileURLToPath(new URL('../vendor/', import.meta.url));
const files = ['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css'];

mkdirSync(vendor, { recursive: true });
for (const file of files) {
  copyFileSync(join(dist, file), join(vendor, file));
}
