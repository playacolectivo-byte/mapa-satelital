import type { CoastalAlignedFrame } from './coastal-image-alignment';
import reference from '../public/data/municipalities/telchac-puerto/reference-2011-20261128.json' with { type: 'json' };

const profiles = new Map(reference.profiles.map(profile => [profile.profile, profile]));
const referenceUrl = '/data/municipalities/telchac-puerto/reference-2011-20261128.json';

export function applyTelchacReferenceReview(frame: CoastalAlignedFrame): CoastalAlignedFrame {
  const { year, municipality, source, version } = reference;
  if (frame.year !== year || frame.release !== source.release) return frame;

  const summary = { ...frame.summary };
  let applied = false;
  const features = frame.layer.features.map(feature => {
    const properties = feature.properties;
    const review = properties.municipality === municipality
      ? profiles.get(String(properties.profile_id))
      : undefined;
    if (!review) return feature;
    applied = true;

    if (properties.image_alignment !== 'photo') {
      summary.photoPositions++;
      if (properties.image_alignment === 'spatial_estimate') summary.spatialPositions--;
      else summary.pendingPositions--;
    }
    if (properties.trajectory_estimate === true) {
      summary.modelLocators--;
      summary.photoComparisons++;
    }

    const point = review.fixed;
    return {
      ...feature,
      geometry: { type: 'LineString' as const, coordinates: [point, point] },
      properties: {
        ...properties,
        baseline_year: year,
        baseline_requested_year: year,
        baseline_date: source.date,
        baseline_coordinate: point,
        baseline_fixed: true,
        comparison_start_year: year,
        comparison_end_year: year,
        date_before: source.date,
        date_after: source.date,
        photo_date: source.date,
        image_alignment: 'photo',
        image_alignment_date: source.date,
        image_alignment_donors: [],
        image_source_review: null,
        image_anchor_coordinate: point,
        photo_anchor_coordinate: point,
        photo_start_kind: 'photo',
        photo_end_kind: 'photo',
        photo_sources: [source],
        photo_source_releases: [source.release],
        photo_metadata_points: [{ release: source.release, date: source.date, coordinate: point }],
        photo_location_matched: true,
        photo_interpretation: true,
        photo_mismatch: false,
        photo_baseline_fallback: false,
        reference_only: true,
        spacing_eligible: true,
        context_review: false,
        estimated: false,
        trajectory_estimate: false,
        scenario_unvalidated: false,
        delta_m: 0,
        scenario_delta_m: null,
        scenario_original_delta_m: null,
        registration_proxy_m: undefined,
        user_reference_method: version,
        fixed_reference_review_version: version,
        reference_method_url: referenceUrl,
        method_url: referenceUrl,
      },
    };
  });
  return applied ? { ...frame, summary, layer: { ...frame.layer, features } } : frame;
}
