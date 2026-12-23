import type {CoastalAnalysisData} from './coastal-analysis.ts';
import {coastalLocalVector} from './coastal-100m-grid.ts';
import type {ScenarioTarget} from './coastal-scenario.ts';
import type {PhotoCoastCapture} from './photo-coast.ts';
import controls from '../public/data/shorelines/photo-alignment/rio-lagartos-2010-2025.json' with {type:'json'};
import coast from '../public/data/shorelines/photo-alignment/rio-lagartos-tramos.json' with {type:'json'};

type Coordinate = [number, number];
type Capture = PhotoCoastCapture & {release: number; tile_zoom: number};
type Profile = {
  longitude: number;
  latitude_base: number | null;
  latitude_latest: number | null;
  baseline: Capture;
  recent: Capture;
  axisRecent?: Capture;
  reason: string | null;
  method: string;
};

const profiles = new Map<string, Profile>();
const controlIds = new Set(controls.profiles.map(row => row.id));
for (const row of coast.profiles) {
  profiles.set(row.id, {
    longitude: row.longitude, latitude_base: row.latitude_base, latitude_latest: row.latitude_latest,
    baseline: coast.captures[row.base], recent: coast.captures[row.latest],
    axisRecent: coast.captures[row.axis_latest],
    reason: row.reason, method: '/data/shorelines/photo-alignment/rio-lagartos-tramos.json',
  });
}
// Keep the five original, user-marked controls authoritative and individually traceable.
for (const row of controls.profiles) {
  profiles.set(row.id, {
    longitude: row.longitude, latitude_base: row.latitude_2010, latitude_latest: row.latitude_2025,
    baseline: controls.baseline, recent: controls.recent, reason: null,
    method: '/data/shorelines/photo-alignment/rio-lagartos-2010-2025.json',
  });
}

function matches(photo: Capture, capture?: PhotoCoastCapture) {
  return capture?.date === photo.date && capture.source === photo.source &&
    capture.provider === photo.provider && capture.resolution_m === photo.resolution_m;
}

export function rioLagartosMark(
  target: ScenarioTarget, cameraYear: number, release: number, capture: PhotoCoastCapture,
  captureFor?: (edition: number) => PhotoCoastCapture | undefined,
): CoastalAnalysisData['features'][number] | undefined {
  const row = profiles.get(target.id);
  if (!row || target.m !== controls.municipality || target.m !== coast.municipality) return;
  const reference = cameraYear === 2010;
  if (!reference && ![2023, 2024, 2025, 2026].includes(cameraYear)) return;

  // Adjacent sections of one displayed mosaic can have different acquisition years.
  const {baseline, recent} = row;
  const photo = reference ? baseline : recent;
  if (release !== photo.release || baseline.release !== controls.baseline.release ||
      !baseline.date.startsWith('2010-') || recent.release !== controls.recent.release ||
      !/^202[3-6]-/.test(recent.date)) return;
  const baseMismatch = reference ? !matches(baseline, capture) :
    !!captureFor && !matches(baseline, captureFor(baseline.release));
  // At a mosaic seam the station and the actual shoreline can lie in different
  // scenes. Accept only the recorded station scene or the verified endpoint.
  const onAxis = row.axisRecent?.release === release && matches(row.axisRecent, capture);
  const recentMismatch = !reference && !matches(recent, capture) && !onAxis;
  const mismatch = baseMismatch || recentMismatch;
  if (mismatch && controlIds.has(target.id)) return;

  const start: Coordinate | null = baseMismatch || row.latitude_base === null ? null :
    [row.longitude, row.latitude_base];
  const end: Coordinate | null = reference ? start :
    recentMismatch || row.latitude_latest === null ? null : [row.longitude, row.latitude_latest];
  const visibleDate = reference ? (baseMismatch ? capture.date : baseline.date) :
    (recentMismatch ? capture.date : recent.date);
  const year = Number(visibleDate.slice(0, 4));
  const photos = reference ? [baseline] : [baseline, recent];
  const common = {
    profile_id: target.id, parent_profile_id: target.parent, municipality: target.m,
    municipality_is_approximate: target.municipality_approximate, coast_type: target.type,
    year, baseline_year: 2010, comparison_start_year: 2010, comparison_end_year: year,
    baseline_fixed: !!start, baseline_coordinate: start, baseline_date: start ? baseline.date : null,
    date_before: start ? baseline.date : null, date_after: visibleDate, photo_date: visibleDate,
    image_alignment_release: release, image_alignment_date: visibleDate,
    cartographic_anchor_coordinate: target.p, method_url: row.method,
    photo_sources: mismatch ? [capture] : photos, photo_source_releases: mismatch ? [release] : photos.map(p => p.release),
    estimated: false, scenario_unvalidated: false, field_validated: false,
  };

  if (!start || !end || (!reference && row.reason)) {
    // A locator never becomes a zero-length measurement or a modelled trajectory.
    return {
      type: 'Feature', id: target.id, geometry: {type: 'Point', coordinates: end ?? start ?? target.p},
      properties: {
        ...common, photo_review_pending: true, photo_interpretation: false, reference_only: false,
        photo_location_matched: !!end, photo_anchor_coordinate: end,
        marked_pending_reason: mismatch
          ? 'Se debe verificar la fecha y la fuente de la foto en este punto.'
          : row.reason || 'La orilla no se distingue con suficiente claridad en esta foto.',
        spacing_eligible: false, delta_m: null, scenario_delta_m: null, direction_unresolved: true,
      },
    };
  }

  // On these north-facing beaches the signed north component is positive seaward.
  const [, delta] = coastalLocalVector(start, end);
  const uncertainty = photos.some(p => p.accuracy_m === null) ? null :
    Math.hypot(...photos.map(p => Math.hypot(p.accuracy_m!, 3)));
  const probes = photos.map(({date, release, tile_zoom}, index) =>
    ({date, release, tile_zoom, coordinate: index === 0 ? start : end}));
  return {
    type: 'Feature', id: target.id, geometry: {type: 'LineString', coordinates: [start, end]},
    properties: {
      ...common, reference_only: reference,
      image_alignment: 'photo', image_anchor_coordinate: end, photo_anchor_coordinate: end,
      marked_shoreline_comparison: true, photo_interpretation: true, photo_location_matched: true,
      photo_start_kind: 'photo', photo_end_kind: 'photo',
      photo_metadata_points: probes, photo_verified_endpoint_releases: [release],
      spacing_eligible: true, delta_m: delta, scenario_delta_m: delta,
      registration_proxy_m: uncertainty,
      direction_unresolved: !reference && (uncertainty === null || Math.abs(delta) <= uncertainty),
    },
  };
}
