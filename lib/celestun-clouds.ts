import type * as Leaflet from 'leaflet';
import { project, type Point } from './view.ts';
import { celestunSpotReference } from './celestun-reference-review.ts';
import type { CelestunTiles } from './celestun-color.ts';

// Alongshore limits from inspection of Wayback 11019. Use the auxiliary
// edition only in cloud/shadow gaps. The adjoining stations stay untouched.
// First and last coastal station, offshore/landward radius and extra
// feathering around the cloud away from the reference line (metres).
const limits = [
  [195, 221, 560, 400, 310],
  [230, 247, 510, 355, 180],
  [294, 302, 670, 635, 270],
  [308, 311, 300, 520, 210],
  [318, 320, 350, 340, 110],
  [350, 352, 300, 440, 190],
];
const scale = 40075016.686 * Math.cos(21.05 * Math.PI / 180);
function station(n: number) {
  // Keep the original mask stationary when adjusting a shoreline guide.
  return project(celestunSpotReference.profiles.find(p => p.profile === 'SC-4-0-' + n)!.locator as Point);
}
const strips = limits.map(([first, last, sea, land, feather]) => {
  const [x, y] = station(first);
  const [u, v] = station(last);
  const length = Math.hypot(u - x, v - y);
  return { x, y, dx: (u-x)/length, dy: (v-y)/length, length: length * scale,
    sea, land, feather };
});
type Strip = typeof strips[number];
function weight(s: Strip, x: number, y: number) {
  const a = (x-s.x)*scale, b = (y-s.y)*scale;
  const along = a*s.dx + b*s.dy;
  const cross = b*s.dx - a*s.dy;
  const radius = cross > 0 ? s.sea : s.land;
  const extension = Math.min(s.feather, Math.max(0, Math.abs(cross)-35)*1.4);
  const edge = Math.min(along, s.length - along) + 75 + extension;
  const t = Math.max(0, Math.min(1, edge/(70+extension*.6), (radius-Math.abs(cross))/(radius*.38)));
  return t*t*(3-2*t);
}
export function celestunCloudOpacity(center: Point) {
  const [x,y] = project(center);
  return Math.max(...strips.map(s => weight(s,x,y)));
}

const url = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/6984/';
export function celestunCloudLayer(L: typeof Leaflet, map: Leaflet.Map, processor: CelestunTiles, report: (visible: boolean) => void) {
  const requests = new WeakMap<HTMLElement, HTMLImageElement>();
  // Match the original water and land palettes separately. Only RGB values
  // change, never the projected pixel coordinates or measurement data.
  class ClearTiles extends L.GridLayer {
    protected createTile(coords: Leaflet.Coords, done: Leaflet.DoneCallback) {
      const { x, y, z } = coords;
      const tile = document.createElement('canvas');
      tile.width = tile.height = 256;
      const size = 2**z;
      const zones = strips.filter(s => {
        const a = ((x+.5)/size-s.x)*scale, b = ((y+.5)/size-s.y)*scale;
        const along = a*s.dx+b*s.dy, pad = scale*.71/size;
        const span = 75 + s.feather + pad;
        return along >= -span && along <= s.length+span && Math.abs(b*s.dx-a*s.dy) <= Math.max(s.sea,s.land)+pad;
      });
      if (!zones.length) {
        queueMicrotask(() => done(undefined,tile));
        return tile;
      }
      const image = new Image();
      requests.set(tile,image);
      const finish = (pixels: ImageData) => {
        if (!requests.has(tile)) return;
        tile.getContext('2d')!.putImageData(pixels,0,0);
        tile.dataset.clear = 'true';
        done(undefined,tile);
      };
      const cached = processor.read(coords,6984);
      if (cached) {
        queueMicrotask(() => finish(cached));
        return tile;
      }
      image.crossOrigin = 'anonymous';
      image.decoding = 'async';
      image.onerror = () => done(new Error('Foto de apoyo no disponible'), tile);
      image.onload = () => {
        const ctx = tile.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const frame = ctx.getImageData(0, 0, 256, 256);
        const p = frame.data;
        ctx.clearRect(0,0,256,256);
        for (let j=0; j<256; j++) for (let i=0; i<256; i++) {
          const index = 4*(256*j+i);
          const u = (x+(i+.5)/256)/size, v = (y+(j+.5)/256)/size;
          let opacity = 0;
          for (const s of zones) {
            opacity = Math.max(opacity, weight(s,u,v));
          }
          p[index+3] = 255*opacity;
        }
        processor.grade(image,{source:{x,y,z},edition:6984,pixels:frame,finish});
      };
      image.src = url + z + '/' + y + '/' + x;
      return tile;
    }
  }
  const layer = new ClearTiles({
    pane: 'overlayPane', minZoom: 11, maxZoom: 20, maxNativeZoom: 17, minNativeZoom: 14,
    bounds: [[20.997,-90.347],[21.092,-90.207]], noWrap: true,
    updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 1,
    className: 'celestun-cloud-tiles',
  });
  const loaded = new Set<string>();
  const key = ({x,y,z}: Leaflet.Coords) => [x,y,z].join('/');
  const status = () => {
    const center = map.getCenter();
    const z = Math.max(14,Math.min(17,Math.round(map.getZoom())));
    const point = map.project(center,z).divideBy(256).floor();
    report(loaded.has([point.x,point.y,z].join('/')) && celestunCloudOpacity([center.lng,center.lat]) >= .5);
  };
  layer.on('tileload', (event: Leaflet.TileEvent) => {
    if (event.tile.dataset.clear) { loaded.add(key(event.coords)); status(); }
  });
  layer.on('tileunload', (event: Leaflet.TileEvent) => {
    loaded.delete(key(event.coords));
    const image = requests.get(event.tile);
    if (!image) return;
    requests.delete(event.tile);
    processor.cancel(image);
    image.onload = image.onerror = null;
    image.removeAttribute('src');
  });
  map.on('moveend',status);
  layer.addTo(map);
  return () => { map.off('moveend',status); layer.remove(); report(false); };
}
