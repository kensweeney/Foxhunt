import { el } from '../dom';
import {
  loadWedgeSettings,
  saveWedgeSettings,
  setWedgeLengthScale,
  setWedgeWidth,
  WEDGE_LENGTH_SCALE_DEFAULT,
  WEDGE_LENGTH_SCALE_MAX,
  WEDGE_LENGTH_SCALE_MIN,
  WEDGE_WIDTH_DEFAULT_DEGREES,
  WEDGE_WIDTH_MAX_DEGREES,
  WEDGE_WIDTH_MIN_DEGREES,
} from '../foxhunt';

export function wedgeSettingsRows(): HTMLElement[] {
  const lengthInput = el('input', {
    type: 'range',
    min: String(WEDGE_LENGTH_SCALE_MIN),
    max: String(WEDGE_LENGTH_SCALE_MAX),
    step: '0.1',
    value: String(WEDGE_LENGTH_SCALE_DEFAULT),
    title: 'Wedge length (1x = signal-based length), shared with the phone page',
    oninput: (event: Event) => setWedgeLengthScale(Number((event.target as HTMLInputElement).value)),
    onchange: () => saveWithAlert(),
  });

  const widthInput = el('input', {
    type: 'range',
    min: String(WEDGE_WIDTH_MIN_DEGREES),
    max: String(WEDGE_WIDTH_MAX_DEGREES),
    step: '1',
    value: String(WEDGE_WIDTH_DEFAULT_DEGREES),
    title: 'Wedge width in degrees (full opening angle), shared with the phone page',
    oninput: (event: Event) => setWedgeWidth(Number((event.target as HTMLInputElement).value)),
    onchange: () => saveWithAlert(),
  });

  void loadWedgeSettings()
    .then((settings) => {
      lengthInput.value = String(settings.mobileWedgeLengthScale);
      widthInput.value = String(settings.mobileWedgeWidthDegrees);
    })
    .catch((error: unknown) => console.warn('Could not load wedge settings', error));

  return [
    el('div', { className: 'layer-row' }, [el('label', {}, ['Wedge length']), lengthInput]),
    el('div', { className: 'layer-row' }, [el('label', {}, ['Wedge width']), widthInput]),
  ];
}

function saveWithAlert(): void {
  saveWedgeSettings().catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    window.alert(`Could not save the wedge settings: ${reason}`);
  });
}
