import {coastalLocalDistance, coastalLocalVector} from './coastal-100m-grid.ts';
import type {MarkedTipReader} from './coastal-image-alignment.ts';
import type {PhotoCoastCapture} from './photo-coast.ts';
import review from '../public/data/shorelines/photo-alignment/tizimin-marcas-2026.json' with {type:'json'};
import east from '../public/data/shorelines/photo-alignment/tizimin-marcas-oriente.json' with {type:'json'};

const marks = new Map(review.profiles.map(row => [row.id, row]));
const eastMarks = new Map(east.profiles.map(row => [row.id, row]));
const scenes = new Map(review.captures.map(c => [c.date, c]));
const eastScenes = new Map(east.captures.map(c => [c.date, c]));
const methodPath = '/data/shorelines/photo-alignment/';

function datedTip(row: typeof east.profiles[number]) {
  const scene = eastScenes.get(row.date);
  return scene && {...scene, tile_zoom: row.tile_zoom};
}

function matches(scene: PhotoCoastCapture, capture?: PhotoCoastCapture) {
  return scene.date === capture?.date && scene.provider === capture.provider &&
    scene.source === capture.source && scene.resolution_m === capture.resolution_m &&
    scene.accuracy_m === capture.accuracy_m;
}

// Marks are readings on the vertical of the displayed white point. They must
// never become donors for neighbours or move the reconstructed reference.
export const tiziminMarkedTip: MarkedTipReader = ({target, year, release, capture, reference, start, common}) => {
  const eastRow = eastMarks.get(target.id);
  const row = eastRow ?? marks.get(target.id);
  if (!row || coastalLocalDistance(start, [row.longitude, row.latitude_base]) > .01) return;
  const batch = eastRow ? east : review;
  if (target.m !== batch.municipality || release !== batch.release || year !== Number(row.date.slice(0, 4))) return;

  // At a mosaic seam the fixed station and its marked tip can be on distinct
  // acquisition dates. Check the station against the catalogue and report the
  // point query at the tip. Both must belong to the same year and edition.
  const catalogue = eastRow ? eastScenes.get(eastRow.catalog_date) : scenes.get(row.date);
  if (!catalogue || catalogue.release !== release || !matches(catalogue, capture) ||
      year !== Number(capture.date.slice(0, 4))) return;
  const recent = eastRow ? datedTip(eastRow) : scenes.get(row.date);
  if (!recent || recent.release !== release) return;
  const method = methodPath + (eastRow ? 'tizimin-marcas-oriente.json' : 'tizimin-marcas-2026.json');
  const base = row.baseline_date ? scenes.get(row.baseline_date) : undefined;
  if (row.baseline_date !== reference.date || (base
    ? reference.kind !== 'photo' || reference.year !== 2010 || !matches(base, reference.captures[0])
    : reference.kind !== 'model' || reference.year !== 2011)) return;

  const end: [number, number] = [start[0], row.latitude_recent];
  const [, delta] = coastalLocalVector(start, end);
  // Same 3 m allowance as photoCoastUncertainty, plus the mark radius.
  const uncertainty = base && reference.error !== null
    ? Math.hypot(reference.error, recent.accuracy_m, 3, 1.1) : null;
  const sources = base ? [base, recent] : [recent];
  const probes = sources.map(({date, release, tile_zoom}) =>
    ({date, release, tile_zoom, coordinate: date === recent.date ? end : start}));
  return {
    type: 'Feature', id: target.id, geometry: {type: 'LineString', coordinates: [start, end]},
    properties: {
      ...common, year, baseline_year: reference.year, comparison_start_year: reference.year,
      comparison_end_year: year, baseline_date: reference.date, date_before: reference.date,
      date_after: recent.date, photo_date: recent.date, delta_m: delta, scenario_delta_m: delta,
      image_alignment: 'photo', image_alignment_date: recent.date, image_alignment_donors: [], image_anchor_coordinate: end,
      photo_anchor_coordinate: end, photo_location_matched: true, photo_mismatch: false,
      photo_sources: sources, photo_source_releases: sources.map(s => s.release),
      photo_metadata_points: probes, photo_start_kind: reference.kind, photo_end_kind: 'photo',
      reference_only: false, context_review: false, photo_interpretation: !!base,
      marked_shoreline_comparison: !!base, shoreline_mark_capture: row.shot,
      estimated: !base, scenario_unvalidated: !base, field_validated: false,
      registration_proxy_m: uncertainty, direction_unresolved: uncertainty === null || Math.abs(delta) <= uncertainty,
      method_url: method, alignment_method_url: method,
      ...(!base && {
        trajectory_estimate: true, trajectory_reference_kind: 'model', trajectory_end_kind: 'photo',
        trajectory_sources: [...reference.captures, recent], scenario_locator_only: false, before_reference: false,
      }),
    },
  };
};
