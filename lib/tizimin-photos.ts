import type {WaybackItem, WaybackMetadata} from '@esri/wayback-core';
import type {CoastalScenario} from './coastal-scenario.ts';
import {metadataCaptureDate} from './esri-captures.ts';
import {cachedEsriNativeZoom, cachedRenderedEsriMetadata} from './esri-catalogue.ts';
import type {CoastalPhotoOption} from './esri-coastal-photos.ts';
import type {PhotoCoastData} from './photo-coast.ts';

type Point = [number, number];
type PhotoPair = [CoastalPhotoOption, CoastalPhotoOption];
const baseRelease = 11019;
const recentRelease = 26334;

// Las dos ediciones cubren toda la costa. Cada una contiene fotos de
// distintas fechas, incluso dentro de un mismo municipio.
export function indexTiziminPhotos(model: CoastalScenario, photos: PhotoCoastData, items: WaybackItem[]) {
  const base = items.find(item => item.releaseNum === baseRelease);
  const recent = items.find(item => item.releaseNum === recentRelease);
  if (!base || !recent) return null;
  const byId = new Map(photos.targets.map(row => [row.id, row.readings]));
  const pairs: PhotoPair[] = [];
  for (const {id, m, p} of model.targets) {
    if (m !== 'Tizimín') continue;
    const readings = byId.get(id);
    // La aceptación de la línea de orilla es independiente de la fecha de la foto.
    const option = (item: WaybackItem): CoastalPhotoOption | null => {
      const row = readings?.find(r => r.releases.includes(item.releaseNum));
      if (!row) return null;
      const {date, provider, source, resolution_m, accuracy_m} = photos.captures[row.capture];
      return {
        key: id + ':' + date, date, year: Number(date.slice(0, 4)), item, editions: [item],
        metadata: {date: Date.parse(date + 'T00:00:00Z'), provider, source, resolution: resolution_m, accuracy: accuracy_m ?? NaN},
        reference: {name: m + ' · ' + id, coordinates: p, zoom: 17}, local: false,
      };
    };
    const first = option(base), last = option(recent);
    if (first && last && first.year < last.year) pairs.push([first, last]);
  }
  return (center: Point) => {
    const scale = Math.cos(center[1] * Math.PI / 180);
    let nearest: PhotoPair | null = null, distance = Infinity;
    for (const pair of pairs) {
      const [lng, lat] = pair[0].reference.coordinates;
      const d = ((lng - center[0]) * scale) ** 2 + (lat - center[1]) ** 2;
      if (d < distance) { distance = d; nearest = pair; }
    }
    return nearest;
  };
}

export function tiziminMetadataAt(photo: CoastalPhotoOption, center: Point, requested: number,
  frame: {key: string; tileZoom?: number} | null) {
  const zoom = frame?.key === 'esri:' + photo.item.releaseNum && frame.tileZoom !== undefined
    ? frame.tileZoom : Math.min(requested, cachedEsriNativeZoom(photo.item, ...center) ?? requested);
  return cachedRenderedEsriMetadata(photo.item, ...center, zoom);
}

// En una unión de mosaicos prevalece la fecha de la imagen del punto exacto.
export function tiziminPhotoAt(photo: CoastalPhotoOption, center: Point, metadata?: (WaybackMetadata & {tileZoom: number}) | null) {
  const date = metadataCaptureDate(metadata);
  if (!date || !metadata || photo.date === date) return photo;
  const year = Number(date.slice(0, 4));
  const validYears = photo.item.releaseNum === baseRelease ? [2010, 2011] : [2021, 2025, 2026];
  if (!validYears.includes(year)) return photo;
  return {...photo, key: 'Tizimín:' + date, year, date, metadata, local: true,
    reference: {name: 'Punto actual · Tizimín', coordinates: center, zoom: metadata.tileZoom}};
}

// Al desplazarse, mantener la elección de foto base o reciente.
export function tiziminYear(requested: number, pair: PhotoPair) {
  return requested === 2010 || requested === 2011 ? pair[0].year : pair[1].year;
}
