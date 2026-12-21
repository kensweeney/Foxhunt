import type { AprsArea, AprsStation } from '../shared/aprs';
import type { FoxhuntCommand } from '../shared/foxhunt';

declare global {
  interface Window {
    foxhunt: {
      onCommand(listener: (command: FoxhuntCommand) => void): void;
    };
    aprs: {
      connect(callSign: string, area: AprsArea): void;
      setArea(area: AprsArea): void;
      onStations(listener: (stations: AprsStation[]) => void): () => void;
    };
  }
}
