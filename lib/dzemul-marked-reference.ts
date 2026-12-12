import type { CoastalAnalysisData } from './coastal-analysis.ts';
import { photoCoastDistance } from './photo-coast.ts';
import { coastalSpacingLinks } from './coastal-spacing.ts';

type Feature = CoastalAnalysisData['features'][number];
type Coordinate = [number, number];
type Endpoint = {
  coordinate: Coordinate;
  release: number;
  date: string;
  provider: string;
  sensor: string;
  uncertainty_m: number;
};
export type DzemulReferenceCorrection = {
  profile: string;
  reference: Endpoint;
  comparisons: (Endpoint & { reference?: Endpoint })[];
  pending: { release: number; reason: string }[];
};

export function applyDzemulReferenceCorrections(
  layer: CoastalAnalysisData, year: number, release: number, marks: DzemulReferenceCorrection[],
): CoastalAnalysisData {
  const byProfile = new Map(marks.map(mark => [mark.profile, mark]));
  const features = layer.features.map((feature): Feature => {
    const p = feature.properties;
    const mark = p.municipality === 'Dzemul' ? byProfile.get(String(p.profile_id)) : undefined;
    if (!mark) return feature;
    const referenceView = year === 2011;
    const comparison = mark.comparisons.find(photo =>
      photo.release === release && photo.date.startsWith(year + '-'),
    );
    const reference = comparison?.reference ?? mark.reference;
    const end = referenceView && release === reference.release ? reference : comparison;
    if (!end) {
      const pending = mark.pending.find(photo => photo.release === release);
      if (!pending) return feature;
      return {
        ...feature,
        geometry: { type: 'Point', coordinates: reference.coordinate },
        properties: {
          ...p, baseline_year: 2011, baseline_fixed: true, baseline_date: reference.date,
          baseline_coordinate: reference.coordinate, delta_m: null, scenario_delta_m: null,
          reference_only: false, photo_interpretation: false, spacing_eligible: false,
          photo_review_pending: true, marked_pending_reason: pending.reason,
        },
      };
    }
    const metres = photoCoastDistance(reference.coordinate, end.coordinate);
    const delta = referenceView ? 0 : Math.sign(end.coordinate[1] - reference.coordinate[1]) * metres;
    const originalUncertainty = typeof p.registration_proxy_m === 'number' ? p.registration_proxy_m : 0;
    const uncertainty = referenceView
      ? reference.uncertainty_m
      : Math.max(originalUncertainty, Math.hypot(reference.uncertainty_m, end.uncertainty_m));
    const captures = referenceView ? [reference] : [reference, end];
    return {
      ...feature,
      geometry: { type: 'LineString', coordinates: [reference.coordinate, end.coordinate] },
      properties: {
        ...p, baseline_year: 2011, baseline_requested_year: 2011, baseline_fixed: true,
        baseline_date: reference.date, date_before: reference.date, date_after: end.date,
        photo_date: end.date, photo_baseline_fallback: false, photo_review_pending: false,
        baseline_coordinate: reference.coordinate, image_anchor_coordinate: end.coordinate,
        photo_anchor_coordinate: end.coordinate, image_alignment_date: end.date,
        image_alignment_release: release, photo_start_kind: 'photo', photo_end_kind: 'photo',
        delta_m: delta, scenario_delta_m: null, reference_only: referenceView,
        photo_interpretation: true, photo_location_matched: true, photo_mismatch: false,
        spacing_eligible: true, estimated: false, scenario_unvalidated: false, context_review: false,
        direction_unresolved: !referenceView && Math.abs(delta) <= uncertainty,
        registration_proxy_m: uncertainty,
        marked_shoreline_comparison: true, dzemul_reference_mark: true,
        preserve_observed_axis: true,
        photo_sources: captures.map(photo => ({ date: photo.date, provider: photo.provider, source: photo.sensor })),
        photo_metadata_points: captures.map(photo => ({ release: photo.release, date: photo.date, coordinate: photo.coordinate })),
      },
    };
  });
  return { ...layer, features: updateSpacing(features) };
}

function updateSpacing(features: Feature[]): Feature[] {
  const measured = new Map(features.flatMap(feature =>
    feature.geometry.type === 'LineString' && feature.properties.photo_interpretation === true
      ? [[String(feature.id), { feature, pair: feature.geometry.coordinates as [Coordinate, Coordinate] }]] as const
      : [],
  ));
  const points = [...measured].map(([id, { pair }]) => ({ id, coordinate: pair[0] }));
  type Distance = { reference: number; observed?: number };
  const spacing = new Map<string, { previous?: Distance; next?: Distance }>();
  for (const { from, to } of coastalSpacingLinks(points, 150)) {
    const a = measured.get(from.id)!;
    const b = measured.get(to.id)!;
    if (!(a.feature.properties.dzemul_reference_mark || b.feature.properties.dzemul_reference_mark)) continue;
    const distance: Distance = { reference: photoCoastDistance(a.pair[0], b.pair[0]) };
    const p = a.feature.properties, q = b.feature.properties;
    if (p.year === 2025 && p.date_after === q.date_after) {
      distance.observed = photoCoastDistance(a.pair[1], b.pair[1]);
    }
    const [west, east] = from.coordinate[0] <= to.coordinate[0] ? [from.id, to.id] : [to.id, from.id];
    spacing.set(west, { ...spacing.get(west), next: distance });
    spacing.set(east, { ...spacing.get(east), previous: distance });
  }
  return features.map(feature => {
    const marked_neighbor_spacing = spacing.get(String(feature.id));
    return marked_neighbor_spacing ? { ...feature, properties: { ...feature.properties, marked_neighbor_spacing } } : feature;
  });
}
