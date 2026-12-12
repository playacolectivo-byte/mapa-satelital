import { coastalLocalDistance, coastalLocalVector, sampleObservedCoast } from './coastal-100m-grid.ts';
import { coastalGridSpacingLinks } from './coastal-spacing.ts';
import type { CoastalAnalysisData } from './coastal-analysis.ts';
import review from './generated/san-felipe-shoreline-review.json' with { type: 'json' };

type Coordinate = [number, number];
type Feature = CoastalAnalysisData['features'][number];
type PhotoPosition = { coordinate: Coordinate; date: string; release: number; sensor: string; uncertainty_m: number };
type Observation = { station_id: string; profile_id: string; recent: PhotoPosition; reference?: PhotoPosition; supplemental?: boolean; pending_reason?: string };
type Segment = { id: string; municipality: string; stations: { id: string; coordinate: Coordinate; chainage_m: number }[] };
export const sanFelipeStations = review.segments as Segment[];
const observations = new Map((review.observations as Observation[]).map(row => [row.station_id, row]));
const supplemental = [...observations.values()].filter(row => row.supplemental);
const profileStations = new Map((review.profile_stations as [string, string][]).map(([profile, station]) => [station, profile]));
const methodUrl = '/data/municipalities/san-felipe/revision-orilla.md';

function observedPosition(feature: Feature, row: Observation, year: number, release: number | null): Feature | undefined {
  const reference = row.reference;
  const matches = (photo: PhotoPosition) => photo.release === release && Number(photo.date.slice(0, 4)) === year;
  const recentView = matches(row.recent);
  if (!recentView && !(reference && matches(reference))) return;
  const position = recentView ? row.recent : reference;
  if (!position) return;
  const common = {
    ...feature.properties,
    profile_id: row.profile_id,
    photo_date: position.date,
    photo_observed_coordinate: position.coordinate,
    method_url: methodUrl,
    photo_audit_method_url: methodUrl,
  };
  if (!reference) {
    return {
      ...feature,
      geometry: { type: 'Point', coordinates: row.recent.coordinate },
      properties: {
        ...common,
        sampling_gap: false,
        spacing_eligible: false,
        baseline_fixed: false,
        photo_review_pending: true,
        marked_pending_reason: 'Orilla del 5 de julio de 2025 marcada en la captura. ' + row.pending_reason,
      },
    };
  }

  const baseline = reference.coordinate;
  const endpoint = position.coordinate;
  // These photographed sites face open water to the north. Use the same two
  // points for the bar, signed change and source links.
  const [, delta] = coastalLocalVector(baseline, endpoint);
  const uncertainty = Math.hypot(reference.uncertainty_m, row.recent.uncertainty_m);
  const referenceYear = Number(reference.date.slice(0, 4));
  const photos = recentView ? [reference, position] : [reference];
  return {
    ...feature,
    geometry: { type: 'LineString', coordinates: [baseline, endpoint] },
    properties: {
      ...common,
      sampling_gap: false,
      ...(Array.isArray(feature.properties.sampling_coordinate) && {
        sampling_profile_distance_m: coastalLocalDistance(feature.properties.sampling_coordinate as Coordinate, baseline),
      }),
      ...(row.supplemental && { spacing_eligible: false, supplemental_profile: true }),
      baseline_year: referenceYear,
      baseline_fixed: true,
      baseline_coordinate: baseline,
      date_before: reference.date,
      date_after: position.date,
      reference_only: !recentView,
      photo_review_pending: false,
      photo_interpretation: true,
      marked_shoreline_comparison: true,
      direct_marked_profile: true,
      photo_sources: photos.map(photo => ({ date: photo.date, provider: 'Esri Wayback', source: photo.sensor })),
      photo_metadata_points: photos.map(photo => ({ release: photo.release, date: photo.date, coordinate: photo.coordinate })),
      delta_m: delta,
      direction_unresolved: recentView && Math.abs(delta) <= uncertainty,
      registration_proxy_m: uncertainty,
    },
  };
}

export function sanFelipeShorelineLayer(layer: CoastalAnalysisData, year: number, release: number | null): CoastalAnalysisData {
  const sampled = sampleObservedCoast(layer, sanFelipeStations, year, 2011);
  const source = new Map(layer.features.map(feature => [feature.properties.profile_id, feature]));
  const features = sampled.features.map(feature => {
    const station = String(feature.properties.sampling_station_id);
    const row = observations.get(station);
    const position = row && observedPosition(feature, row, year, release);
    if (position) return position;
    if (feature.properties.sampling_gap !== true) return feature;
    const profile = row?.profile_id ?? profileStations.get(station);
    const date = profile && source.get(profile)?.properties.image_alignment_date;
    const hasDatedImage = typeof date === 'string' && date.startsWith(year + '-');
    return {
      ...feature,
      properties: {
        ...feature.properties, ...(profile && { profile_id: profile }),
        ...(hasDatedImage && { sampling_observed_date: date }),
        sampling_study_reason: row && year === 2025
          ? 'La marca de esta estación pertenece a la foto del 5 de julio de 2025.'
          : 'Falta una comparación verificada con la referencia de 2010 para esta estación.',
        sampling_method_url: methodUrl,
      },
    };
  });
  const byStation = new Map(features.map(feature => [String(feature.properties.sampling_station_id), feature]));
  for (const { from, to, pending } of coastalGridSpacingLinks({ ...sampled, features })) {
    const previous = byStation.get(from.id);
    const next = byStation.get(to.id);
    if (pending || previous?.geometry.type !== 'LineString' || next?.geometry.type !== 'LineString') continue;
    if (previous.properties.date_before !== next.properties.date_before ||
        previous.properties.date_after !== next.properties.date_after) continue;
    const [previousReference, previousObserved] = previous.geometry.coordinates as [Coordinate, Coordinate];
    const [nextReference, nextObserved] = next.geometry.coordinates as [Coordinate, Coordinate];
    const spacing = {
      reference: coastalLocalDistance(previousReference, nextReference),
      ...(!previous.properties.reference_only && { observed: coastalLocalDistance(previousObserved, nextObserved) }),
    };
    previous.properties = { ...previous.properties, marked_neighbor_spacing: {
      ...previous.properties.marked_neighbor_spacing as object, next: spacing,
    } };
    next.properties = { ...next.properties, marked_neighbor_spacing: {
      ...next.properties.marked_neighbor_spacing as object, previous: spacing,
    } };
  }
  for (const row of supplemental) {
    const feature = observedPosition({
      type: 'Feature', id: row.profile_id, geometry: { type: 'Point', coordinates: row.recent.coordinate },
      properties: { municipality: 'San Felipe', year },
    }, row, year, release);
    if (feature) features.push(feature);
  }
  return { ...sampled, features };
}
