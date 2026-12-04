import type { CoastalAlignedFrame } from './coastal-image-alignment';
import { coastalLocalVector } from './coastal-100m-grid.ts';

type ReviewSource = {
  date: string;
  release: number;
  provider: string;
  source: string;
  resolution_m: number;
  accuracy_m: number;
  native_tile_zoom: number;
  tile_url: string;
  metadata_layer_url: string;
};

type ReferenceProfile = { profile: string; fixed: number[]; axis: { seaward_unit_east_north: number[] } };
type ReferenceRegister = { version: string; year: number; municipality: string; source: ReviewSource; profiles: ReferenceProfile[] };
type ComparisonProfile = {
  profile: string;
  reference: { year: number; date: string; release: number; coordinate: number[]; version: string };
  axis: ReferenceProfile['axis'];
  source: ReviewSource;
  endpoint: number[];
  combined_position_proxy_m: number;
};
type ComparisonRegister = {
  year: number;
  show_unreviewed_guides?: boolean;
  profiles: ComparisonProfile[];
  pending_profiles: {
    profile: string;
    release: number;
    reason: string;
    visual_guide?: { endpoint: number[]; seaward_unit_east_north?: number[] };
  }[];
};

export function municipalReferenceReview(
  reference: ReferenceRegister,
  referenceUrl: string,
  comparisonRegister?: ComparisonRegister,
  comparisonUrl = referenceUrl,
) {
  const profiles = new Map(reference.profiles.map(profile => [profile.profile, profile]));
  const comparisons = new Map(comparisonRegister?.profiles.map(comparison => [comparison.profile, comparison]));
  const pendingComparisons = new Map(comparisonRegister?.pending_profiles.map(profile => [profile.profile, profile]));

  function fixedReference(profile: string): [number, number] | undefined {
    const point = profiles.get(profile)?.fixed;
    return point ? [point[0], point[1]] : undefined;
  }

  function apply(frame: CoastalAlignedFrame): CoastalAlignedFrame {
    const { year, municipality, source, version } = reference;
    const referenceFrame = frame.year === year && frame.release === source.release;
    const comparisonFrame = comparisonRegister ? frame.year === comparisonRegister.year : frame.year > year;
    if (!referenceFrame && !comparisonFrame) return frame;

    const summary = { ...frame.summary };
    let applied = false;
    const features = frame.layer.features.map(feature => {
      const properties = feature.properties;
      if (properties.municipality !== municipality) return feature;
      const id = String(properties.profile_id);
      const review = profiles.get(id);
      const pending = comparisonFrame ? pendingComparisons.get(id) : undefined;
      if (!review && !pending) return feature;
      applied = true;

      const comparison = comparisonFrame ? comparisons.get(id) : undefined;
      // A new municipal revision may leave this profile intact. Apply the measured
      // endpoint only while its actual point and axis still match the saved base.
      if (!review || (comparisonFrame && (!comparison || frame.release !== comparison.source.release
        || year !== comparison.reference.year || source.date !== comparison.reference.date
        || source.release !== comparison.reference.release
        || !review.fixed.every((value, i) => value === comparison.reference.coordinate[i])
        || !review.axis.seaward_unit_east_north.every((value, i) => value === comparison.axis.seaward_unit_east_north[i])))) {
        const geometry = feature.geometry;
        const line = geometry.type === 'LineString' ? geometry.coordinates : undefined;
        const start = review?.fixed ?? line?.[0] ?? (geometry.type === 'Point' ? geometry.coordinates : undefined);
        if (!start) return feature;
        const markedGuide = pending?.release === frame.release ? pending.visual_guide : undefined;
        // Keep a legacy endpoint as a visual guide while the new axis awaits a reading.
        const hasGuide = line?.length === 2 && line[0].some((value, i) => value !== line[1][i]);
        const legacyGuide = comparisonRegister && comparisonRegister.show_unreviewed_guides !== false && !pending && hasGuide ? line[1] : undefined;
        const end = markedGuide?.endpoint ?? legacyGuide ?? start;
        const guideAxis = review?.axis.seaward_unit_east_north ?? markedGuide?.seaward_unit_east_north;
        const [east, north] = coastalLocalVector([start[0], start[1]], [end[0], end[1]]);
        const guideDistance = Math.hypot(east, north);
        let guideDirection: 'toward-land' | 'toward-water' | null = null;
        if (guideAxis) {
          const alongAxis = east * guideAxis[0] + north * guideAxis[1];
          if (alongAxis !== 0) guideDirection = alongAxis < 0 ? 'toward-land' : 'toward-water';
        }
        if (properties.photo_interpretation === true) summary.photoComparisons--;
        return {
          ...feature,
          geometry: { type: 'LineString' as const, coordinates: [start, end] },
          properties: {
            ...properties,
            baseline_year: year,
            baseline_requested_year: year,
            baseline_date: review ? source.date : null,
            baseline_coordinate: review ? start : null,
            baseline_fixed: !!review,
            comparison_start_year: year,
            date_before: review ? source.date : null,
            date_after: null,
            photo_date: null,
            photo_interpretation: false,
            photo_review_pending: true,
            ...(guideDistance > 0 && {
              visual_guide: true,
              visual_guide_direction: guideDirection,
              visual_guide_distance_m: guideDistance,
            }),
            photo_sources: review ? [source] : [],
            photo_source_releases: review ? [source.release] : [],
            photo_metadata_points: review ? [{ release: source.release, date: source.date, coordinate: start }] : [],
            marked_pending_reason: pending?.release === frame.release ? pending.reason
              : review ? 'El perfil parte del punto fijo de ' + year + '. El cruce de la orilla de ' + frame.year + ' está pendiente de revisión sobre ese eje.'
                : 'El perfil sigue pendiente de una referencia de ' + year + ' revisada.',
            reference_only: false,
            spacing_eligible: !!review,
            estimated: true,
            direction_unresolved: true,
            delta_m: null,
            scenario_delta_m: null,
            registration_proxy_m: null,
            user_reference_method: version,
            fixed_reference_review_version: version,
            reference_method_url: referenceUrl,
            method_url: pending ? comparisonUrl : referenceUrl,
          },
        };
      }

      const start = review.fixed as [number, number];
      const baseProbe = { release: source.release, date: source.date, coordinate: start };
      if (properties.image_alignment !== 'photo') {
        summary.photoPositions++;
        if (properties.image_alignment === 'spatial_estimate') summary.spatialPositions--;
        else summary.pendingPositions--;
      }
      if (properties.trajectory_estimate === true) {
        summary.modelLocators--;
        summary.photoComparisons++;
      }

      const end = (comparison?.endpoint ?? start) as [number, number];
      const endSource = comparison?.source ?? source;
      const referenceVersion = comparison?.reference.version ?? version;
      const axis = review.axis.seaward_unit_east_north;
      const [east, north] = coastalLocalVector(start, end);
      const delta = Math.hypot(east, north) * Math.sign(east * axis[0] + north * axis[1]);
      const error = comparison?.combined_position_proxy_m;
      return {
        ...feature,
        geometry: { type: 'LineString' as const, coordinates: [start, end] },
        properties: {
          ...properties,
          baseline_year: year,
          baseline_requested_year: year,
          baseline_date: source.date,
          baseline_coordinate: start,
          baseline_fixed: true,
          comparison_start_year: year,
          comparison_end_year: frame.year,
          date_before: source.date,
          date_after: endSource.date,
          photo_date: endSource.date,
          image_alignment: 'photo',
          image_alignment_date: endSource.date,
          image_alignment_donors: [],
          image_source_review: null,
          image_anchor_coordinate: end,
          photo_anchor_coordinate: end,
          photo_start_kind: 'photo',
          photo_end_kind: 'photo',
          photo_sources: referenceFrame ? [source] : [source, endSource],
          photo_source_releases: referenceFrame ? [source.release] : [source.release, endSource.release],
          photo_metadata_points: referenceFrame ? [baseProbe]
            : [baseProbe, { release: endSource.release, date: endSource.date, coordinate: end }],
          photo_location_matched: true,
          photo_interpretation: true,
          photo_review_pending: false,
          photo_mismatch: false,
          photo_baseline_fallback: false,
          reference_only: referenceFrame,
          spacing_eligible: true,
          context_review: false,
          estimated: false,
          trajectory_estimate: false,
          scenario_unvalidated: false,
          delta_m: delta,
          scenario_delta_m: null,
          scenario_original_delta_m: null,
          registration_proxy_m: error,
          user_reference_method: referenceVersion,
          fixed_reference_review_version: referenceVersion,
          reference_method_url: referenceUrl,
          method_url: referenceFrame ? referenceUrl : comparisonUrl,
          ...(comparisonFrame && {
            marked_shoreline_comparison: true,
            direction_unresolved: error !== undefined && Math.abs(delta) <= error,
          }),
        },
      };
    });
    return applied ? { ...frame, summary, layer: { ...frame.layer, features } } : frame;
  }

  return { fixedReference, apply };
}
