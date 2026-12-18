import type { WaybackItem } from '@esri/wayback-core';
import type { CoastalPhotoOption } from './esri-coastal-photos.ts';
import type { CoastalAlignedFrame } from './coastal-image-alignment.ts';
import { municipalReferenceReview } from './municipal-reference-review.ts';
import grid from '../public/data/municipalities/celestun/reference-2011-20261217.json' with { type: 'json' };
import april from '../public/data/municipalities/celestun/spot-2011-04-23.json' with { type: 'json' };
import shoreline from '../public/data/municipalities/celestun/visible-shore-review.json' with { type: 'json' };
import survey from '../public/data/municipalities/celestun/shoreline-2025.json' with { type: 'json' };
import { coastalLocalVector } from './coastal-100m-grid.ts';
import type { Bounds } from './view.ts';

type Coordinate = [number, number];
const method = '/data/municipalities/celestun/reference-2011-20261217.json';
const surveyMethod = '/data/municipalities/celestun/shoreline-2025.json';
const readings = new Map(survey.profiles.map(p => [p.profile, p]));
export const celestunSpotReference = { ...april, bounds: april.bounds as Bounds, attribution: april.provider };
// A guide on the visible shore is not proof of a 2011 waterline.
const estimates = new Map(shoreline.profiles.map(p => [p.profile, p]));
const spacing: Readonly<Record<string, number>> = shoreline.spacing_m;
const locations = grid.profiles.map(p => {
  const estimate = p.fixed ? undefined : estimates.get(p.profile);
  const note = estimate && 'Guía visual · ' + (estimate.support_date ?? 'fecha sin confirmar') +
    (estimate.offset_from_edge_m > 1 ? ' · a ' + estimate.offset_from_edge_m.toFixed(1) + ' m del borde detectado' : '') +
    '. Falta confirmar la orilla de 2011.';
  const locator = estimate?.locator ?? p.locator;
  const row = readings.get(p.profile);
  // A future edit of a reference or its axis invalidates this crossing.
  const reading = row && row.release === p.recent_release &&
    row.reference_date === (estimate ? estimate.support_date : p.source_date) &&
    locator.every((v,i) => v === row.reference[i]) &&
    p.axis.seaward_unit_east_north.every((v,i) => v === row.axis[i]) ? row : undefined;
  const pending = !reading ? 'Falta revisar este eje en la imagen reciente.'
    : reading.pending ?? (!p.fixed || !reading.date.startsWith('2025-') ? 'Falta verificar la pareja de fotos.' : null);
  return {
    ...p, spacing_m: spacing[p.profile] ?? p.spacing_m, estimate, locator, reading,
    reason: note ?? p.reason, comparison_pending: pending,
    recent_date: reading?.date ?? p.recent_date,
    axis: { ...p.axis, lateral_m: estimate?.lateral_m ?? p.axis.lateral_m },
  };
});
const stations = new Map(locations.map(p => [p.profile, p]));
const sourceFor = (date: string, release: number) =>
  survey.sources.find(s => s.date === date && s.release === release)
    ?? grid.sources.find(s => s.date === date && s.release === release)!;

export function celestunReviewLocation(id: string): Coordinate | undefined {
  return stations.get(id)?.locator as Coordinate | undefined;
}

export function nearestCelestunStation([lng, lat]: Coordinate) {
  const scale = Math.cos(lat * Math.PI / 180);
  const distance = (p: typeof locations[number]) =>
    ((p.locator[0] - lng) * scale) ** 2 + (p.locator[1] - lat) ** 2;
  return locations.reduce((a, b) => distance(a) <= distance(b) ? a : b);
}

// The transparent image contains five separate strips. Its bounding box
// also includes unaffected Esri stations and open water.
export function inCelestunSpot(center: Coordinate) {
  const p = nearestCelestunStation(center);
  if (!p.estimate) return false;
  const east = (center[0] - p.locator[0]) * 111320 * Math.cos(center[1] * Math.PI / 180);
  const north = (center[1] - p.locator[1]) * 110710;
  const [x, y] = p.axis.seaward_unit_east_north;
  return Math.abs(east * x + north * y) <= 176 && Math.abs(east * y - north * x) <= 56;
}

// The selector tracks the requested survey year. Preserve actual acquisition
// dates even where the mosaic contains a different year or a cloud.
export function celestunReviewPhotos(items: WaybackItem[], center: Coordinate): CoastalPhotoOption[] {
  const p = nearestCelestunStation(center);
  const options: CoastalPhotoOption[] = [];
  for (const year of [2011, 2025]) {
    const date = year === 2011 ? p.source_date : p.recent_date;
    const src = sourceFor(date, year === 2011 ? p.release : p.recent_release);
    const item = items.find(i => i.releaseNum === src.release);
    if (!item) continue;
    options.push({
      key: grid.municipality + ':' + p.profile + ':' + date, year, date, item, editions: [item],
      reference: { name: grid.municipality + ' · ' + p.profile, coordinates: p.locator as Coordinate, zoom: 17 },
      metadata: { date: Date.parse(date + 'T00:00:00Z'), provider: src.provider, source: src.source,
        accuracy: src.accuracy_m, resolution: src.resolution_m },
      local: false,
    });
  }
  return options;
}

// Each date owns a disjoint set of stations. Never transfer a reading to
// another edition or use a provisional locator as a comparison origin.
const reviews = grid.sources.filter(s => s.date.startsWith('2011-')).map(source => {
  const profiles = locations.flatMap(p => p.fixed && p.source_date === source.date && p.release === source.release
    ? [{ ...p, fixed: p.fixed }] : []);
  return municipalReferenceReview({ ...grid, source, profiles }, method, {
    year: 2025, show_unreviewed_guides: false,
    pending_profiles: profiles.flatMap(p => p.comparison_pending
      ? [{ profile: p.profile, release: p.recent_release, reason: p.comparison_pending }] : []),
    profiles: profiles.flatMap(p => {
      if (p.comparison_pending || !p.reading) return [];
      const recent = sourceFor(p.recent_date, p.recent_release);
      return [{
        profile: p.profile, axis: p.axis, source: recent, endpoint: p.reading.endpoint,
        reference: { year: grid.year, date: source.date, release: source.release,
          coordinate: p.fixed, version: grid.version },
        combined_position_proxy_m: Math.hypot(source.accuracy_m, p.tracing_uncertainty_m!, recent.accuracy_m, p.reading.tracing_uncertainty_m),
      }];
    }),
  }, surveyMethod);
});

export function applyCelestunReferenceReview(frame: CoastalAlignedFrame, mosaic = false): CoastalAlignedFrame {
  if (frame.year !== grid.year && frame.year !== 2025) return frame;
  const historical = frame.year === grid.year;
  const editions = historical ? [11019, 27946] : [22252, 26334];
  const alternate = mosaic && frame.release !== null && editions.includes(frame.release)
    ? editions.find(edition => edition !== frame.release) : undefined;
  const features: CoastalAlignedFrame['layer']['features'] = locations.map(p => {
    const pending = !p.fixed || (historical && frame.release !== p.release && alternate !== p.release);
    return {
      type: 'Feature', id: p.profile, geometry: { type: 'Point', coordinates: p.locator },
      properties: {
        municipality: grid.municipality, profile_id: p.profile, coast_type: 'Playa · estación de revisión',
        year: frame.year, baseline_year: grid.year, baseline_fixed: false, baseline_coordinate: p.locator,
        grid_segment: p.segment, grid_chainage_m: p.chainage_m, grid_spacing_m: 100,
        grid_reference_spacing_m: p.spacing_m, reference_only: historical,
        photo_interpretation: false, photo_review_pending: true, provisional_reference: pending,
        reference_review_note: p.reason ?? (pending ? 'Referencia revisada en otra edición de 2011.' : undefined),
        delta_m: null, method_url: method,
        ...(p.estimate ? {
          marked_pending_reason: p.reason,
          ...(p.estimate.support_date ? { photo_sources: [{ date: p.estimate.support_date,
            provider: 'Esri Wayback', source: 'Edición ' + p.estimate.release }] } : {}),
          method_url: '/data/municipalities/celestun/visible-shore-review.json',
        } : {}),
      },
    };
  });
  const initial = { ...frame, layer: { ...frame.layer, features } };
  const apply = (input: CoastalAlignedFrame) =>
    reviews.reduce<CoastalAlignedFrame>((f, review) => review.apply(f), input);
  const reviewed = apply(initial);
  const other = alternate ? apply({ ...initial, release: alternate }) : null;
  if (historical && other) {
    reviewed.layer.features = reviewed.layer.features.map((feature, i) =>
      locations[i].release === other.release ? other.layer.features[i] : feature);
  } else if (!historical) {
    reviewed.layer.features = reviewed.layer.features.map((feature, i) => {
      const p = stations.get(String(feature.id))!;
      const f = other && p.recent_release === other.release ? other.layer.features[i] : feature;
      if (!p.reading || !p.comparison_pending || (!other && frame.release !== p.recent_release)) return f;
      const end = p.reading.endpoint as Coordinate;
      const [e,n] = coastalLocalVector(p.locator as Coordinate, end);
      const [a,b] = p.reading.axis;
      const along = e*a + n*b;
      const source = sourceFor(p.recent_date,p.recent_release);
      return { ...f, geometry: { type: 'LineString', coordinates: [p.locator, end] },
        properties: { ...f.properties, visual_guide: true, automatic_shore_proposal: true,
          visual_guide_distance_m: Math.hypot(e,n),
          visual_guide_direction: along > 0 ? 'toward-water' : along < 0 ? 'toward-land' : undefined,
          estimated: true, direction_unresolved: true, photo_date: source.date,
          photo_sources: [...(Array.isArray(f.properties.photo_sources) ? f.properties.photo_sources : []), source],
          marked_pending_reason: p.comparison_pending, method_url: surveyMethod,
          photo_review_pending: true, photo_interpretation: false, delta_m: null } };
    });
  }
  const total = features.length;
  const measured = reviewed.layer.features.filter(f => f.properties.photo_interpretation).length;
  return { ...reviewed, summary: {
    audited: total, beachProfiles: total, structures: 0, otherCoasts: 0,
    photoPositions: measured, pendingPositions: total - measured, spatialPositions: 0,
    photoComparisons: historical ? 0 : measured, modelLocators: 0,
  } };
}
