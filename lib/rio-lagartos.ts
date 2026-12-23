import type {WaybackItem, WaybackMetadata} from '@esri/wayback-core';
import type {CoastalScenario} from './coastal-scenario.ts';
import type {CoastalPhotoOption} from './esri-coastal-photos.ts';
import {metadataCaptureDate} from './esri-captures.ts';
import type {PhotoCoastData} from './photo-coast.ts';

// Encuadre inicial de la revisión local junto a SC-7-0-149.
export const rioLagartosReview = {
  tramo: '2010-2025',
  profile: 'SC-7-0-149',
  center: [-88.036733, 21.610418] as [number, number],
  zoom: 18,
  years: [2010, 2025] as const,
};

type Point = [number, number];
type PhotoPair = [CoastalPhotoOption, CoastalPhotoOption];

// Las dos ediciones cubren los 377 perfiles. La fecha de adquisición del
// mosaico reciente varía entre tramos aunque su número de edición sea el mismo.
export function indexRioLagartosPhotos(model: CoastalScenario, photos: PhotoCoastData, items: WaybackItem[]) {
  const base = items.find(item => item.releaseNum === 11019);
  const recent = items.find(item => item.releaseNum === 26334);
  if (!base || !recent) return null;
  const byId = new Map(photos.targets.map(row => [row.id, row.readings]));
  const pairs: PhotoPair[] = [];
  for (const {id, m, p} of model.targets) {
    if (m !== 'Río Lagartos') continue;
    const readings = byId.get(id);
    // Una foto puede estar fechada aunque aún falte validar la orilla.
    const option = (item: WaybackItem): CoastalPhotoOption | null => {
      const row = readings?.find(r => r.releases.includes(item.releaseNum));
      if (!row) return null;
      const capture = photos.captures[row.capture];
      const {date, provider, source, resolution_m, accuracy_m} = capture;
      return {
        key: id + ':' + date, date, year: Number(date.slice(0, 4)), item, editions: [item],
        metadata: {date: Date.parse(date + 'T00:00:00Z'), provider, source, resolution: resolution_m, accuracy: accuracy_m ?? NaN},
        reference: {name: m + ' · ' + id, coordinates: p, zoom: 17}, local: false,
      };
    };
    const first = option(base), last = option(recent);
    if (first && last && first.year < last.year) pairs.push([first, last]);
  }
  // La costa se dobla en la bocana. Usar solo la longitud confundiría las dos orillas.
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

// El selector consulta la misma escala que la ficha de la foto. Al pasar a
// 2010 se conserva el límite de detalle de la edición reciente por separado.
export function rioLagartosRecentZoom(requested: number, release: number | undefined,
  frame: {key: string; tileZoom?: number} | null, recentNative?: number) {
  if (release === undefined) return requested;
  if (frame?.key === 'esri:' + release && frame.tileZoom !== undefined) return frame.tileZoom;
  return Math.min(requested, recentNative ?? requested);
}

// En el borde de un mosaico, la fecha exacta del centro puede diferir
// del perfil más cercano. Se mantiene la misma edición al cambiar la fecha.
export function rioLagartosPairAt(pair: PhotoPair, center: Point, zoom: number, metadata?: WaybackMetadata | null): PhotoPair {
  const [base, recent] = pair;
  const date = metadataCaptureDate(metadata);
  if (!date || !metadata || date === recent.date) return pair;
  const year = Number(date.slice(0, 4));
  if (year < 2023 || year > 2026) return pair;
  return [base, {...recent, date, year, metadata, key: 'Río Lagartos:' + date, local: true,
    reference: {name: 'Punto actual · Río Lagartos', coordinates: center, zoom}}];
}

// El usuario elige entre la base y la toma reciente. Al desplazarse de
// 2023 a 2025 se conserva la toma reciente aunque el año anterior desaparezca.
export function rioLagartosYear(requested: number, years: number[]) {
  return requested === years[0] ? years[0] : years[1] ?? requested;
}
