import type { WaybackItem } from '@esri/wayback-core';
import type { CoastalPhotoOption } from './esri-coastal-photos.ts';
import type { CoastalAlignedFrame } from './coastal-image-alignment.ts';
import { municipalReferenceReview } from './municipal-reference-review.ts';
import grid from '../public/data/municipalities/celestun/reference-2011-20261217.json' with { type: 'json' };
import april from '../public/data/municipalities/celestun/spot-2011-04-23.json' with { type: 'json' };
import shoreline from '../public/data/municipalities/celestun/visible-shore-review.json' with { type: 'json' };
import survey from '../public/data/municipalities/celestun/shoreline-2025.json' with { type: 'json' };
import mx from '../public/data/municipalities/celestun/spot-mx-2011.json' with { type: 'json' };
import { coastalLocalVector } from './coastal-100m-grid.ts';
import type { Bounds } from './view.ts';

type Coordinate = [number, number];
const method = '/data/municipalities/celestun/reference-2011-20261217.json';
const surveyMethod = '/data/municipalities/celestun/shoreline-2025.json';
const readings = new Map(survey.profiles.map(p => [p.profile, p]));
export const celestunSpotReference = { ...april, bounds: april.bounds as Bounds, attribution: april.provider };
export const celestunMxInset = { ...mx, bounds: mx.bounds as Bounds, attribution: mx.provider };
const mxMethod = '/data/municipalities/celestun/spot-mx-2011.json';
const mxRows = new Map(mx.profiles.map(p => [p.profile, p]));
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

export function celestunAuxiliaryLocation(id: string): Coordinate | undefined {
  return stations.get(id)?.locator as Coordinate | undefined;
}

export function celestunReviewLocation(id: string): Coordinate | undefined {
  return mxRows.get(id)?.reference as Coordinate | undefined ?? celestunAuxiliaryLocation(id);
}

const mapLocations = locations.map(p => {
  const spot = mxRows.get(p.profile);
  return { ...p, spot, locator: spot?.reference ?? p.locator };
});
// These are the reviewed origins, including MX corrections, never the sampling
// positions or the tips of the 2025 bars. Keep one array across raster changes.
export const celestunReferences = mapLocations.map(p => ({
  id: p.profile, coordinate: p.locator as Coordinate,
}));

export function nearestCelestunStation([lng, lat]: Coordinate) {
  const scale = Math.cos(lat * Math.PI / 180);
  const distance = (p: typeof locations[number]) =>
    ((p.locator[0] - lng) * scale) ** 2 + (p.locator[1] - lat) ** 2;
  return mapLocations.reduce((a, b) => distance(a) <= distance(b) ? a : b);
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

export function applyCelestunAuxiliaryReview(frame: CoastalAlignedFrame, mosaic = false): CoastalAlignedFrame {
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

// The visible-shore guides remain the audit trail. Apply the registered MX
// survey last, only on the two mosaics actually reviewed for Celestún.
export function applyCelestunReferenceReview(frame: CoastalAlignedFrame, mosaic = false): CoastalAlignedFrame {
  const base = applyCelestunAuxiliaryReview(frame, mosaic);
  const historical = frame.year === 2011;
  const editions = historical ? [11019,27946] : [22252,26334];
  if ((!historical && frame.year !== 2025) || !editions.includes(frame.release ?? -1)) return base;
  const source = { date: mx.date, provider: mx.provider, source: mx.source, resolution_m: mx.resolution_m };
  const matches = (a: number[], b: number[]) => a.every((v,i) => v === b[i]);
  const features: CoastalAlignedFrame['layer']['features'] = base.layer.features.map(f => {
    const id = String(f.id);
    const r = mxRows.get(id);
    if (!r) return f;
    const station = stations.get(id)!;
    const row = station.reading;
    const origin = r.reference as Coordinate;
    const properties = {
      municipality: grid.municipality, profile_id: id, coast_type: 'Playa · estación de revisión',
      year: frame.year, baseline_year: 2011, baseline_date: mx.date, baseline_coordinate: origin,
      sampling_coordinate: r.station, grid_spacing_m: 100, grid_segment: station.segment,
      grid_chainage_m: station.chainage_m, grid_reference_spacing_m: station.spacing_m,
      baseline_fixed: true, baseline_estimated: true, reference_only: historical,
      spot_method: r.method, spot_review_reason: r.review_reason, reference_method_url: mxMethod,
      method_url: mxMethod, photo_sources: [source], estimated: true, direction_unresolved: true,
      photo_interpretation: historical, photo_review_pending: !historical, delta_m: null,
    };
    const neighbor = r.neighbour ? readings.get(r.neighbour) : null;
    const valid = row && (mosaic || frame.release === r.release) &&
      row.release === r.release && row.date === r.date && matches(row.axis,r.axis) &&
      matches(row.reference,r.prior_reference) && matches(row.endpoint,r.prior_endpoint) &&
      (!r.neighbour || (neighbor && neighbor.release === r.release && neighbor.date === r.date &&
        r.neighbour_endpoint && matches(neighbor.endpoint,r.neighbour_endpoint)));
    const end = r.endpoint as Coordinate | null;
    const pending = r.pending ?? 'Falta revisar el cruce con esta edición o este eje.';
    if (historical || !valid || !end || r.pending || !r.date.startsWith('2025-')) {
      return { type: 'Feature', id, geometry: {type:'Point',coordinates:origin},
        properties: { ...properties, provisional_reference: true,
          photo_date: historical ? mx.date : valid ? r.date : undefined,
          marked_pending_reason: historical ? undefined : valid ? pending : 'Sin pareja compatible con esta edición.' } };
    }
    const [a,b] = r.axis;
    const project = (point: Coordinate) => {
      const [e,n] = coastalLocalVector(origin,point);
      return e*a+n*b;
    };
    const delta = project(end);
    const recent = sourceFor(r.date,r.release);
    const margin = mx.registration_m + mx.p90_m + recent.accuracy_m +
      row.tracing_uncertainty_m + Math.abs(delta-project(r.prior_endpoint as Coordinate));
    // Check both independent band picks. Continuity estimates never
    // establish a direction, even if the signed distance is large.
    const along = delta-project(r.prior_reference as Coordinate);
    const unresolved = !!r.review_reason || Math.abs(delta)<=margin ||
      [r.nir_m,r.swir_m].some(x => (along-x)*Math.sign(delta)<=margin);
    return { type: 'Feature', id, geometry: { type:'LineString',coordinates:[origin,end] },
      properties: { ...properties, photo_sources:[source,recent], photo_date:r.date,
        date_before:mx.date, date_after:r.date, photo_interpretation:true, photo_review_pending:false,
        marked_shoreline_comparison:true, direction_unresolved:unresolved, registration_proxy_m:margin,
        spot_interpolated_endpoint:!!r.neighbour, delta_m:delta } };
  });
  const count = features.filter(f => f.properties.photo_interpretation).length;
  return { ...base, layer:{ ...base.layer, features }, summary:{ ...base.summary,
    photoPositions:count, pendingPositions:features.length-count, photoComparisons:historical ? 0 : count } };
}

export function celestunBalance(frame: CoastalAlignedFrame) {
  let gain=0, loss=0, pending=0, uncertain=0, provisional=0, unchanged=0;
  for (const {properties:p} of frame.layer.features) {
    if (typeof p.delta_m !== 'number' || p.photo_review_pending || p.reference_only) { pending++; continue; }
    if (p.delta_m>0) gain++;
    else if (p.delta_m<0) loss++;
    else unchanged++;
    if (p.direction_unresolved) uncertain++;
    if (p.spot_review_reason) provisional++;
  }
  return {gain,loss,unchanged,pending,uncertain,provisional};
}
