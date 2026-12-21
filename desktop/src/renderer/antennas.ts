import { el } from './dom';
import { FOX_ANTENNAS_URL } from './config';
import type { AntennaConfig } from '../../../shared/heatmap/model.js';

let cached: Promise<AntennaConfig> | null = null;

// The antenna types come from the server, so the forms always match the config.
export function loadAntennaConfig(): Promise<AntennaConfig> {
  if (!cached) {
    cached = fetch(FOX_ANTENNAS_URL)
      .then(async (response) => {
        if (!response.ok) throw new Error(`server responded ${response.status}`);
        return (await response.json()) as AntennaConfig;
      })
      .catch((error: unknown) => {
        cached = null;
        throw error;
      });
  }
  return cached;
}

// One option per antenna type, with its gain. The option for current is selected.
export function antennaOptions(config: AntennaConfig, current: string | undefined): HTMLOptionElement[] {
  return Object.entries(config.antennas).map(([name, model]) => {
    const gain = model.gain_dbi > 0 ? `+${model.gain_dbi}` : `${model.gain_dbi}`;
    return el('option', { value: name, textContent: `${name} (${gain} dBi)`, selected: name === current });
  });
}
