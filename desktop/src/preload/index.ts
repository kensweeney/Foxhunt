import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AprsArea, AprsStation } from '../shared/aprs';
import type { FoxhuntCommand } from '../shared/foxhunt';

contextBridge.exposeInMainWorld('foxhunt', {
  onCommand: (listener: (command: FoxhuntCommand) => void): void => {
    ipcRenderer.on('foxhunt:command', (_event, command: FoxhuntCommand) => listener(command));
  },
});

contextBridge.exposeInMainWorld('aprs', {
  connect: (callSign: string, area: AprsArea): void => {
    ipcRenderer.send('aprs:connect', callSign, area);
  },
  setArea: (area: AprsArea): void => {
    ipcRenderer.send('aprs:set-area', area);
  },
  onStations: (listener: (stations: AprsStation[]) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, stations: AprsStation[]): void => listener(stations);
    ipcRenderer.on('aprs:stations', handler);
    return () => {
      ipcRenderer.removeListener('aprs:stations', handler);
    };
  },
});
