import type { WaybackItem } from '@esri/wayback-core';
import type { CoastalAlignedFrame } from './coastal-image-alignment';
import type { CoastalPhotoOption } from './esri-coastal-photos';
import { coastalLocalVector } from './coastal-100m-grid.ts';
import reference from '../public/data/municipalities/telchac-puerto/reference-2011-20261128.json' with { type: 'json' };
import comparisonRegister from '../public/data/municipalities/telchac-puerto/comparison-2025-20261128.json' with { type: 'json' };

const profiles = new Map(reference.profiles.map(profile => [profile.profile, profile]));
const comparisons = new Map(comparisonRegister.profiles.map(comparison => [comparison.profile, comparison]));
const pendingComparisons = new Map(comparisonRegister.pending_profiles.map(profile => [profile.profile, profile]));
const referenceUrl = '/data/municipalities/telchac-puerto/reference-2011-20261128.json';
const comparisonUrl = '/data/municipalities/telchac-puerto/comparison-2025-20261128.json';

export function telchacFixedReference(profile: string): [number, number] | undefined {
  const point = profiles.get(profile)?.fixed;
  return point ? [point[0], point[1]] : undefined;
}

export function telchacReviewedPhoto(items: WaybackItem[], longitude: number): CoastalPhotoOption | null {
  const distance = (comparison: (typeof comparisonRegister.profiles)[number]) =>
    Math.abs(comparison.reference.coordinate[0] - longitude);
  const closest = comparisonRegister.profiles.reduce((nearest, candidate) =>
    distance(candidate) < distance(nearest) ? candidate : nearest);
  const item = items.find(edition => edition.releaseNum === closest.source.release);
  if (!item) return null;

  const { source, profile, endpoint, year, municipality } = closest;
  return {
    key: 'esri-capture:' + source.date,
    date: source.date,
    year,
    item,
    editions: [item],
    metadata: {
      date: Date.parse(source.date + 'T00:00:00Z'),
      provider: source.provider,
      source: source.source,
      resolution: source.resolution_m,
      accuracy: source.accuracy_m,
    },
    reference: { name: municipality + ' · ' + profile, coordinates: [endpoint[0], endpoint[1]], zoom: 17 },
    local: false,
  };
}

export function applyTelchacReferenceReview(frame: CoastalAlignedFrame): CoastalAlignedFrame {
  const { year, municipality, source, version } = reference;
  const referenceFrame = frame.year === year && frame.release === source.release;
  const comparisonFrame = frame.year === comparisonRegister.year;
  if (!referenceFrame && !comparisonFrame) return frame;

  const summary = { ...frame.summary };
  let applied = false;
  const features = frame.layer.features.map(feature => {
    const properties = feature.properties;
    const review = properties.municipality === municipality
      ? profiles.get(String(properties.profile_id))
      : undefined;
    if (!review) return feature;
    applied = true;

    const start = review.fixed as [number, number];
    const baseProbe = { release: source.release, date: source.date, coordinate: start };
    const comparison = comparisonFrame ? comparisons.get(review.profile) : undefined;
    const pending = comparisonFrame ? pendingComparisons.get(review.profile) : undefined;
    // A new municipal revision may leave this profile intact. Apply the measured
    // endpoint only while its actual point and axis still match the saved base.
    if (comparisonFrame && (!comparison || frame.release !== comparison.source.release
      || year !== comparison.reference.year || source.date !== comparison.reference.date
      || source.release !== comparison.reference.release
      || !review.fixed.every((value, i) => value === comparison.reference.coordinate[i])
      || !review.axis.seaward_unit_east_north.every((value, i) => value === comparison.axis.seaward_unit_east_north[i]))) {
      // Keep a legacy endpoint as a visual guide while the new axis awaits a reading.
      const line = feature.geometry.type === 'LineString' ? feature.geometry.coordinates : undefined;
      const hasGuide = line?.length === 2 && line[0].some((value, i) => value !== line[1][i]);
      const end = !pending && hasGuide ? line[1] : start;
      if (properties.photo_interpretation === true) summary.photoComparisons--;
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
          date_before: source.date,
          date_after: null,
          photo_date: null,
          photo_interpretation: false,
          photo_review_pending: true,
          photo_sources: [source],
          photo_source_releases: [source.release],
          photo_metadata_points: [baseProbe],
          marked_pending_reason: pending?.release === frame.release ? pending.reason
            : 'El perfil parte del punto fijo de 2011. El cruce de la orilla de 2025 está pendiente de revisión sobre ese eje.',
          reference_only: false,
          spacing_eligible: true,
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
