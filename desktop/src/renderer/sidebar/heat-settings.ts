import { el } from '../dom';
import { setHeatOpacity } from '../foxhunt';

export function heatOpacityRow(): HTMLElement {
  const input = el('input', {
    type: 'range',
    min: '0.05',
    max: '1',
    step: '0.05',
    value: '0.6',
    title: 'Heat map opacity',
    oninput: (event: Event) => setHeatOpacity(Number((event.target as HTMLInputElement).value)),
  });
  return el('div', { className: 'layer-row' }, [el('label', {}, ['Heat opacity']), input]);
}
