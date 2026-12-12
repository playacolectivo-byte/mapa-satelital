import type { WaybackItem } from '@esri/wayback-core';
import { coastalLocalDistance, coastalLocalVector } from './coastal-100m-grid.ts';
import { coastalGridSpacingLinks } from './coastal-spacing.ts';
import type { Bounds } from './view.ts';
import type { CoastalAnalysisData } from './coastal-analysis.ts';
import type { CoastalPhotoOption } from './esri-coastal-photos.ts';
import rows from './generated/sisal-shoreline-review.json' with { type: 'json' };
import eastRows from './generated/sisal-oriente-shoreline-review.json' with { type: 'json' };
import westRows from './generated/sisal-bocana-shoreline-review.json' with { type: 'json' };
import furtherEastRows from './generated/sisal-este-shoreline-review.json' with { type: 'json' };

type Coordinate = [number, number];
type Position = {
  coordinate: Coordinate;
  date: string;
  release: number;
  sensor: string;
  resolution_m: number;
  provider: string;
  uncertainty_m: number;
};
type Observation = {
  id: string;
  segment: string;
  profileId: string;
  chainage: number;
  nominal: Coordinate;
  reference: Position;
  recent?: Position;
  pendingReason?: string;
  referenceInterpolated?: boolean;
};

type WestObservation = Omit<Observation, 'reference'> & {
  reference?: Position;
  sourceProfiles: string[];
  compatibleRecentRelease?: number;
};
const west = westRows as WestObservation[];
const town = rows as Observation[];
const east = eastRows as Observation[];
const observations = [...town, ...east];
const furtherEast = furtherEastRows as Observation[];
const furtherEastReference = furtherEast[0].reference;
const townStation = town.find(row => row.profileId === 'SC-31-0-2')!;
const reference = townStation.reference;
const eastReference = east.find(row => row.profileId === 'SC-5-0-22')!.reference;
const recent = townStation.recent!;
const westRecent = west.find(row => row.chainage === 4000)!.recent!;
const gapRows = west.filter(row => row.recent?.date.startsWith('2024'));
const gapPhoto = gapRows[4].recent!;
const westMosaicBoundary = -90.077;
export const sisalWestPreviewBounds: Bounds = [-90.0745, 21.155, -90.0465, 21.166];
export const sisalGapYear = Number(gapPhoto.date.slice(0, 4));
const yearOf = (position: Position) => Number(position.date.slice(0, 4));
export const sisalTileZoomLimits = { [reference.release]: 17, [eastReference.release]: 17, [recent.release]: 17, [westRecent.release]: 17 };
const westEnd = (west[0].reference!.coordinate[0] + town[0].reference.coordinate[0]) / 2;
const eastStart = (town.at(-1)!.reference.coordinate[0] + east[0].reference.coordinate[0]) / 2;
const furtherEastStart = (east.at(-1)!.reference.coordinate[0] + furtherEastReference.coordinate[0]) / 2;

export type SisalSection = { year: number; name: string; bounds: Bounds; profiles: ReadonlySet<string> };

function referenceSection(
  name: string, stations: (Observation | WestObservation)[], west: number, east: number,
  year = yearOf(stations[0].reference!),
): SisalSection {
  const latitudes = stations.map(row => (row.reference?.coordinate ?? row.nominal)[1]);
  return {
    year,
    name,
    bounds: [west, Math.min(...latitudes) - .0017, east, Math.max(...latitudes) + .0017],
    profiles: new Set(stations.map(row => row.profileId)),
  };
}

const eastSplit = (east[8].reference.coordinate[0] + east[9].reference.coordinate[0]) / 2;

const westSection = referenceSection('Poniente de la bocana', west,
  west.at(-1)!.nominal[0] - .00045, westEnd, yearOf(eastReference));
westSection.bounds[1] -= .004;
westSection.bounds[3] += .004;
export const sisalWestSections: readonly SisalSection[] = [westSection];

export function isNearSisalWestSection(point: Coordinate): boolean {
  const [west, south, east, north] = westSection.bounds;
  return point[0] >= west - .008 && point[0] <= east &&
    point[1] >= south - .008 && point[1] <= north + .008;
}
const gapSection = referenceSection('Poniente de la bocana · foto del 30 mar 2024', gapRows,
  gapRows.at(-1)!.nominal[0] - .00045, gapRows[0].nominal[0] + .00045, sisalGapYear);

const townSection = referenceSection('Sisal', town,
  westEnd, eastStart);
const eastFirstSection = referenceSection('Sisal oriente', east.slice(0, 9), eastStart, eastSplit);
const eastLastSection = referenceSection('Sisal oriente', east.slice(9),
  eastSplit, furtherEastStart);

export const sisalHistoricalSections: ReadonlyMap<number, readonly SisalSection[]> = new Map([
  [yearOf(reference), [townSection]],
  [yearOf(eastReference), [eastFirstSection, eastLastSection]],
]);
export const sisalHistoricalYears = [...sisalHistoricalSections.keys()];
export const sisalGapSections = [gapSection];

export type SisalEdge = 'west' | 'east';
type SisalContinuation = { year: number; index: number; entry: Coordinate; west?: boolean };

const continueIn2011 = {
  year: yearOf(furtherEastReference), index: 0, entry: furtherEastReference.coordinate,
};
const sisalContinuations = new Map<SisalSection, Partial<Record<SisalEdge, SisalContinuation>>>([
  [westSection, { east: {
    year: townSection.year, index: 0, entry: town[0].reference.coordinate,
  } }],
  [townSection, {
    west: { year: westSection.year, index: 0, entry: west[0].reference!.coordinate, west: true },
    east: continueIn2011,
  }],
  [eastFirstSection, { west: {
    year: townSection.year, index: 0, entry: town.at(-1)!.reference.coordinate,
  } }],
  [eastLastSection, { east: continueIn2011 }],
]);

export function sisalContinuation(section: SisalSection, edge: SisalEdge) {
  return sisalContinuations.get(section)?.[edge];
}

export function isSisalWestMosaic(point: Coordinate | null): boolean {
  return !!point && point[0] < westMosaicBoundary && point[1] < 21.18;
}

export function nearSisalWestGap(point: Coordinate | null): boolean {
  return !!point && point[0] >= gapSection.bounds[0] - .01 &&
    point[0] <= gapSection.bounds[2] + .01 && point[1] > 21.15 && point[1] < 21.167;
}

export function sisalReferenceAt(point: Coordinate) {
  const [longitude] = point;
  if (longitude < westEnd) return { year: westSection.year, index: 0, west: true };
  if (longitude < eastStart) return { year: townSection.year, index: 0, west: false };
  if (longitude < furtherEastStart) {
    return { year: eastFirstSection.year, index: longitude < eastSplit ? 0 : 1, west: false };
  }
  return { year: yearOf(furtherEastReference), index: 0, west: false };
}

export function sisalReferenceYear(point: Coordinate | null): number {
  return point ? sisalReferenceAt(point).year : townSection.year;
}

export function isSisalReviewLocation(point: Coordinate | null): boolean {
  return !!point && point[0] >= -90.201 && point[0] <= -90.0017 && point[1] >= 21.087 && point[1] <= 21.181;
}

export function sisalPhotoOptions(items: WaybackItem[], positions = [reference, eastReference, recent]): CoastalPhotoOption[] {
  return positions.flatMap(photo => {
    const item = items.find(candidate => candidate.releaseNum === photo.release);
    if (!item) return [];
    return [{
      key: 'sisal:' + photo.date,
      date: photo.date,
      year: yearOf(photo),
      item,
      editions: [item],
      metadata: {
        date: Date.parse(photo.date + 'T00:00:00Z'),
        provider: photo.provider,
        source: photo.sensor,
        resolution: photo.resolution_m,
        accuracy: photo.uncertainty_m,
      },
      reference: { name: 'Sisal', coordinates: photo.coordinate, zoom: 17 },
      referenceOnly: photo === reference || photo === eastReference,
      local: true,
    }];
  });
}

export function hunucmaReviewPhotoOptions(
  options: CoastalPhotoOption[], items: WaybackItem[], useSisalPhotos: boolean, westMosaic = false, selectGap = false,
): CoastalPhotoOption[] {
  const reviewed = new Map(options
    .filter(photo => photo.year === 2011 || photo.year === 2025)
    .map(photo => [photo.year, photo]));
  for (const photo of sisalPhotoOptions(items)) {
    if (photo.referenceOnly || useSisalPhotos || !reviewed.has(photo.year)) {
      reviewed.set(photo.year, photo);
    }
  }
  const local = selectGap ? [gapPhoto] : westMosaic ? [westRecent] : [];
  for (const photo of sisalPhotoOptions(items, local)) reviewed.set(photo.year, photo);
  return [...reviewed.values()].sort((a, b) => a.year - b.year);
}

export function applySisalShoreline(
  layer: CoastalAnalysisData, year: number, release: number | null, section?: SisalSection | null,
): CoastalAnalysisData {
  const historical = [reference, eastReference].some(photo => year === yearOf(photo) && release === photo.release);
  const showEastReference = year === yearOf(furtherEastReference) && release === furtherEastReference.release;
  const showCurrent = year === yearOf(recent) && release === recent.release;
  const showWest = year === yearOf(westRecent) && release === westRecent.release;
  const showGap = year === sisalGapYear && release === gapPhoto.release;
  const restricted = sisalHistoricalSections.has(year) || year === sisalGapYear || !!section;
  if (restricted && (!(historical || showGap) || (section && section.year !== year))) {
    return { ...layer, features: [] };
  }
  if (!historical && !showEastReference && !showCurrent && !showWest && !showGap) return layer;

  const westSource = showCurrent
    ? west.filter(row => row.compatibleRecentRelease === release || gapRows.includes(row))
    : showGap ? gapRows : west;
  const visibleObservations: (Observation | WestObservation)[] = historical
    ? [...observations, ...west].filter(row =>
      (row.reference?.release === release || (!row.reference && release === eastReference.release)) &&
      (!section || section.profiles.has(row.profileId)))
    : showEastReference ? furtherEast : [...(showCurrent ? [...observations, ...furtherEast] : []), ...westSource];
  const displayingReference = historical || showEastReference;

  const features = visibleObservations.map((row): CoastalAnalysisData['features'][number] => {
    const base = row.reference?.coordinate ?? row.nominal;
    const observed = row.recent;
    const matchesEdition = observed?.release === release ||
      ('compatibleRecentRelease' in row && row.compatibleRecentRelease === release);
    const visible = displayingReference ? row.reference :
      observed && matchesEdition && yearOf(observed) === year ? observed : undefined;
    const methodUrl = row.referenceInterpolated !== undefined
      ? '/data/municipalities/hunucma/sisal-marcas-2025-metodo.md#continuacion-al-oriente-de-sisal'
      : 'sourceProfiles' in row
      ? '/data/municipalities/hunucma/sisal-bocana-revision-orilla.md'
      : row.reference?.release === eastReference.release
        ? '/data/municipalities/hunucma/sisal-oriente-revision-orilla.md'
        : '/data/municipalities/hunucma/sisal-revision-orilla.md';
    const properties = {
      municipality: 'Hunucmá', profile_id: row.profileId, year,
      sampling_station: true, sampling_station_id: row.id, sampling_coordinate: row.nominal,
      grid_segment: row.segment, grid_chainage_m: row.chainage, grid_spacing_m: 100,
      baseline_year: row.reference ? yearOf(row.reference) : yearOf(eastReference),
      baseline_date: row.reference?.date,
      baseline_coordinate: base, baseline_fixed: !!row.reference,
      method_url: methodUrl, photo_audit_method_url: methodUrl,
    };
    if (!visible || !row.reference) {
      const pendingReason = row.pendingReason ?? (row.recent?.date.startsWith('2024')
        ? 'En este punto se verificó la foto del 30 de marzo de 2024. Consulta la franja de 2024 para ver la barra.'
        : undefined);
      return {
        type: 'Feature', id: row.id, geometry: { type: 'Point', coordinates: base },
        properties: { ...properties, photo_review_pending: true, marked_pending_reason: pendingReason, delta_m: null },
      };
    }
    const [, delta] = coastalLocalVector(base, visible.coordinate);
    const uncertainty = displayingReference ? row.reference.uncertainty_m : Math.hypot(row.reference.uncertainty_m, visible.uncertainty_m);
    const photos = displayingReference ? [row.reference] : [row.reference, visible];
    return {
      type: 'Feature', id: row.id, geometry: { type: 'LineString', coordinates: [base, visible.coordinate] },
      properties: {
        ...properties, photo_date: visible.date, photo_observed_coordinate: visible.coordinate,
        date_before: row.reference.date, date_after: visible.date, reference_only: displayingReference,
        delta_m: delta, registration_proxy_m: uncertainty,
        direction_unresolved: !displayingReference && Math.abs(delta) <= uncertainty,
        ...(row.referenceInterpolated && { baseline_spatial_interpolation: true, estimated: !displayingReference }),
        photo_interpretation: true, marked_shoreline_comparison: true, direct_marked_profile: true,
        photo_sources: photos.map(photo => ({ date: photo.date, provider: photo.provider, source: photo.sensor, resolution_m: photo.resolution_m })),
        photo_metadata_points: photos.map(photo => ({
          release: photo === visible && !displayingReference ? release : photo.release,
          date: photo.date, coordinate: photo.coordinate,
        })),
      },
    };
  });

  const byId = new Map(features.map(feature => [String(feature.id), feature]));
  for (const { from, to } of coastalGridSpacingLinks({ ...layer, features })) {
    const left = byId.get(from.id);
    const right = byId.get(to.id);
    if (left?.geometry.type !== 'LineString' || right?.geometry.type !== 'LineString') continue;
    const [a0,a1] = left.geometry.coordinates as [Coordinate,Coordinate];
    const [b0,b1] = right.geometry.coordinates as [Coordinate,Coordinate];
    const spacing = { reference: coastalLocalDistance(a0,b0), ...(!displayingReference && { observed: coastalLocalDistance(a1,b1) }) };
    left.properties.marked_neighbor_spacing = { ...left.properties.marked_neighbor_spacing as object, next: spacing };
    right.properties.marked_neighbor_spacing = { ...right.properties.marked_neighbor_spacing as object, previous: spacing };
  }
  if (restricted) return { ...layer, features };
  const replaced = new Set(visibleObservations.flatMap(row =>
    'sourceProfiles' in row ? [row.profileId, ...row.sourceProfiles] : [row.profileId]));
  const retained = layer.features.filter(feature => {
    if (replaced.has(String(feature.properties.profile_id))) return false;
    const controls = feature.properties.grid_source_profile_ids;
    return !Array.isArray(controls) || !controls.length || !controls.every(id => replaced.has(String(id)));
  });
  return { ...layer, features: [...retained, ...features] };
}
