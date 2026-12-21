import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { FoxhuntCommand } from '../shared/foxhunt';

export function installAppMenu(onFoxhuntCommand: (command: FoxhuntCommand) => void): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Foxhunt',
      submenu: [
        { label: 'List Reports…', click: () => onFoxhuntCommand('list') },
        { type: 'separator' },
        { label: 'Reset Foxhunt Data…', click: () => onFoxhuntCommand('reset') },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
