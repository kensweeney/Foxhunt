import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';
import { requireElement } from './dom';
import { BASEMAPS, createMap } from './map';
import { initAprs } from './aprs';
import { initFoxhunt, syncHeatLayer } from './foxhunt';
import { syncOverlays } from './overlays';
import { mountNavigation } from './sidebar/navigation';
import { mountLayerTree } from './sidebar/layer-tree';

const map = createMap(requireElement('map'), BASEMAPS[0]);
map.on('style.load', () => {
  syncOverlays(map);
  syncHeatLayer(map);
});
initAprs(map);
initFoxhunt(map);

mountNavigation(requireElement('navigation'), map);
mountLayerTree(requireElement('layers'), map);
