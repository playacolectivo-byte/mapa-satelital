import type { CoastalAlignedFrame, createCoastalImageAlignment } from './coastal-image-alignment.ts';
import { coastalLocalVector } from './coastal-100m-grid.ts';
import { municipalReferenceReview } from './municipal-reference-review.ts';
import type { Bounds } from './view.ts';
import referenceData from '../public/data/municipalities/dzidzantun/reference-2011-20261208.json' with { type: 'json' };
import comparisonData from '../public/data/municipalities/dzidzantun/comparison-2025-20261210.json' with { type: 'json' };
import pilot from '../public/data/municipalities/dzidzantun/shore-proposals.json' with { type: 'json' };

type DzidzantunStation = {
  profile: string;
  coordinate: number[];
  chainage_m: number;
  trace_chainage_m: number;
  status: string;
  fixed?: number[];
  adjusted_coordinate?: number[];
  axis: {
    comparison_origin: number[];
    seaward_unit_east_north: number[];
  };
  evidence: {
    user_mark?: { revision: string; capture_number: number; previous_coordinate: number[] };
    other_date_mark?: { capture_number: number; capture_date: string; release: number;
      previous_coordinate: number[]; coordinate: number[]; reason: string };
    other_date_mark_history?: { capture_number: number }[];
    spot_reference?: { previous_coordinate: number[]; shore_chainage_m: number };
    spot_user_mark?: { capture_sha256: string; capture_date: string;
      previous_coordinate: number[]; fixed_coordinate: number[] };
    spot_spacing_adjustment?: { capture_date: string;
      previous_coordinate: number[]; fixed_coordinate: number[] };
  };
};

const grid = {
  ...referenceData,
  segments: referenceData.segments as readonly { id: string; trace: number[][]; stations: readonly DzidzantunStation[] }[],
};
export { grid as dzidzantunReferenceGrid };
const methodUrl = '/data/municipalities/dzidzantun/reference-2011-20261208.json';
const comparisonUrl = '/data/municipalities/dzidzantun/comparison-2025-20261210.json';
const pendingShoreline = new Map(comparisonData.pending_profiles.map(row => [row.profile, row]));
const proposalUrl = '/data/municipalities/dzidzantun/shore-proposals.json';
const proposals = new Map(pilot.proposals.map(row => [row.profile, row]));
const currentPilot = pilot.reference_version === grid.version && pilot.reference_release === grid.reference_source.release;
export const dzidzantunSpotReference = {
  ...grid.spot_reference,
  bounds: grid.spot_reference.bounds as Bounds,
  attribution: grid.spot_reference.provider,
};
const stations = grid.segments.flatMap(segment => segment.stations.map(station => ({ ...station, segment: segment.id })));
const byProfile = new Map(stations.map(station => [station.profile, station]));
const reviewedSpacing: Readonly<Record<string, number>> = grid.spot_reference.spacing_revision.display_spacing_m_by_end_profile;
const referenceRegister = {
  version: grid.version,
  year: grid.year,
  municipality: grid.municipality,
  source: grid.reference_source,
  profiles: stations.flatMap(({ profile, fixed, status, axis }) =>
    status === 'marked_2011' && fixed ? [{ profile, fixed, axis }] : []),
};
const markedReference = municipalReferenceReview(referenceRegister, methodUrl);
// Include the original verified control only for its comparison. Its 2011
// feature stays with the municipal source, including the original metadata.
const comparisonReview = municipalReferenceReview({
  ...referenceRegister,
  profiles: [...referenceRegister.profiles, ...stations.flatMap(({ profile, fixed, status, axis }) =>
    status === 'verified' && fixed && comparisonData.profiles.some(row => row.profile === profile)
      ? [{ profile, fixed, axis }] : [])],
}, methodUrl, {
  year: comparisonData.year,
  profiles: comparisonData.profiles,
  pending_profiles: [],
  show_unreviewed_guides: false,
}, comparisonUrl);

export function dzidzantunReviewLocation(profile: string): [number, number] | undefined {
  const station = byProfile.get(profile);
  const coordinate = station?.axis.comparison_origin;
  return coordinate ? [coordinate[0], coordinate[1]] : undefined;
}

export function dzidzantunReviewCapture(center: readonly number[], release: number | null, tileZoom?: number, showProposals = false) {
  if (release !== comparisonData.release || tileZoom === undefined) return;
  const area = comparisonData.verified_capture_areas.find(({ bounds: [w, s, e, n], tile_zooms }) =>
    tile_zooms.includes(tileZoom) && center[0] >= w && center[0] <= e && center[1] >= s && center[1] <= n);
  if (area) return comparisonData.sources[area.date as keyof typeof comparisonData.sources];
  if (!showProposals || !currentPilot || release !== pilot.release) return;
  const match = pilot.proposals.find(({ capture_bounds: [w, s, e, n], observation }) =>
    observation.reviewed_tile_zooms.includes(tileZoom) && center[0] >= w && center[0] <= e && center[1] >= s && center[1] <= n);
  if (match) return pilot.sources[match.observation.date as keyof typeof pilot.sources];
}

export function readDzidzantunReviewFrame(
  alignment: Pick<ReturnType<typeof createCoastalImageAlignment>, 'read'>,
  year: number,
  release: number | null,
  tileZoom?: number,
  showProposals = false,
): CoastalAlignedFrame {
  if (year === grid.year) {
    return applyDzidzantunReferenceReview(alignment.read(year, grid.review_edition));
  }
  // The baseline remains available while replacement photo tiles are loading.
  // Comparison guides require a confirmed edition and source tile level.
  const confirmedRelease = tileZoom === undefined ? null : release;
  return applyDzidzantunReferenceReview(alignment.read(year, confirmedRelease, tileZoom), tileZoom, showProposals);
}

export function applyDzidzantunReferenceReview(frame: CoastalAlignedFrame, tileZoom?: number, showProposals = false): CoastalAlignedFrame {
  if (frame.year !== 2025 && (frame.year !== grid.year || frame.release !== grid.review_edition)) return frame;

  const local = new Map(frame.layer.features.filter(feature => feature.properties.municipality === grid.municipality)
    .map(feature => [String(feature.properties.profile_id), feature]));
  if (!local.size) return frame;

  const features: CoastalAlignedFrame['layer']['features'] = stations.map(station => {
    const point = station.axis.comparison_origin;
    const stationProperties = {
      grid_segment: station.segment,
      grid_chainage_m: station.chainage_m,
      grid_spacing_m: grid.spacing_m,
      grid_reference_spacing_m: reviewedSpacing[station.profile],
      baseline_coordinate: point,
      reference_method_url: methodUrl,
    };
    const reviewed = local.get(station.profile);
    if (station.status === 'verified' && reviewed?.properties.baseline_fixed === true) {
      return { ...reviewed, properties: { ...reviewed.properties, ...stationProperties } };
    }

    const historical = frame.year === grid.year;
    if (station.status === 'aligned_spot_2011') {
      const { date, provider, source } = dzidzantunSpotReference;
      return {
        type: 'Feature',
        id: station.profile,
        geometry: { type: 'Point', coordinates: point },
        properties: {
          ...stationProperties,
          profile_id: station.profile,
          municipality: grid.municipality,
          coast_type: 'Playa · estación de revisión',
          year: frame.year,
          baseline_year: grid.year,
          baseline_date: date,
          baseline_fixed: true,
          date_before: date,
          reference_only: historical,
          photo_date: historical ? date : null,
          photo_review_pending: !historical,
          photo_interpretation: historical,
          photo_sources: [{ date, provider, source }],
          fixed_reference_review_version: grid.version,
          delta_m: historical ? 0 : null,
          marked_pending_reason: historical ? undefined
            : 'El perfil parte de la orilla del 25 de febrero de 2011. El cruce de 2025 está pendiente de revisión.',
          method_url: methodUrl,
        },
      };
    }

    const note = station.evidence.other_date_mark?.reason ?? (
      station.status === 'pending_2011_coverage'
        ? 'Punto provisional trazado con apoyo de un mosaico de 2010. Falta una toma de 2011 verificable en esta estación.'
        : 'Punto propuesto sobre la toma del 1 de agosto de 2011. Falta verificar el cruce de la orilla.'
    );
    return {
      type: 'Feature',
      id: station.profile,
      geometry: { type: 'Point', coordinates: point },
      properties: {
        ...stationProperties,
        profile_id: station.profile,
        municipality: grid.municipality,
        coast_type: 'Playa · estación de revisión',
        year: frame.year,
        baseline_year: grid.year,
        baseline_fixed: false,
        provisional_reference: station.status !== 'marked_2011',
        photo_review_pending: true,
        photo_interpretation: false,
        delta_m: null,
        reference_review_note: station.status === 'marked_2011' ? undefined : note,
        method_url: methodUrl,
      },
    };
  });

  const retained = frame.layer.features.filter(feature => feature.properties.municipality !== grid.municipality);
  const previousPending = [...local.values()].filter(feature => feature.properties.photo_review_pending === true).length;
  const pending = features.filter(feature => feature.properties.photo_review_pending === true).length;
  const canCompare = frame.year === comparisonData.year && frame.release === comparisonData.release
    && tileZoom !== undefined && tileZoom <= 18;
  const reviewed = (canCompare ? comparisonReview : markedReference).apply({
    ...frame,
    summary: {
      ...frame.summary,
      pendingPositions: frame.summary.pendingPositions - previousPending + pending,
      photoPositions: frame.summary.photoPositions + features.filter(feature => feature.properties.photo_interpretation === true
        && local.get(String(feature.id))?.properties.photo_interpretation !== true).length,
    },
    layer: { ...frame.layer, features: [...retained, ...features] },
  });
  if (!canCompare) return reviewed;
  const comparisons = reviewed.layer.features.filter(feature => feature.properties.municipality === grid.municipality
    && feature.properties.marked_shoreline_comparison === true);
  reviewed.summary.photoComparisons += comparisons.length;

  // Apply the guides after the municipal review has resolved the actual 2011 origins.
  const guides: CoastalAlignedFrame['layer']['features'] = reviewed.layer.features.map(feature => {
    const { properties, geometry } = feature;
    if (properties.municipality !== grid.municipality || properties.photo_review_pending !== true) return feature;
    const profile = String(properties.profile_id);
    const manual = pendingShoreline.get(profile);
    const row = manual ?? (showProposals && currentPilot ? proposals.get(profile) : undefined);
    const station = byProfile.get(profile);
    if (!row || !station || row.release !== frame.release
      || !['aligned_spot_2011', 'proposed_2011', 'marked_2011', 'verified'].includes(station.status)) return feature;
    if (!manual && properties.visual_guide) return feature;
    const { observation, reference } = row;
    const point = geometry.type === 'Point' ? geometry.coordinates : geometry.type === 'LineString' ? geometry.coordinates[0] : undefined;
    const { date, provider, source } = station.status === 'aligned_spot_2011' ? dzidzantunSpotReference : grid.reference_source;
    if (!point || tileZoom > Math.max(...observation.reviewed_tile_zooms) || reference.date !== date
      || !point.every((value, i) => value === reference.coordinate[i])
      || !station.axis.seaward_unit_east_north.every((value, i) => value === reference.axis[i])) return feature;

    const endpoint = observation.endpoint as [number, number];
    const reason = manual?.reason ?? [
      'Propuesta automática pendiente de revisión.',
      observation.date.startsWith('2025-') ? '' : 'Falta una toma de 2025.',
      properties.baseline_fixed === true ? '' : 'La referencia de 2011 es provisional.',
      'Incertidumbre de registro aproximada de ' + observation.registration_proxy_m.toFixed(1) + ' m.',
    ].filter(Boolean).join(' ');
    // Colour the apparent motion along the seaward axis, including in the overview.
    // The guide remains pending even when its direction is visible.
    const along = observation.along_reference_axis_m;
    const direction = along > 0 ? 'toward-water' : along < 0 ? 'toward-land' : undefined;
    return {
      ...feature,
      geometry: { type: 'LineString', coordinates: [point, endpoint] },
      properties: {
        ...properties,
        baseline_date: date,
        date_before: date,
        photo_date: observation.date,
        photo_sources: properties.photo_sources ?? [{ date, provider, source }],
        visual_guide: true,
        visual_guide_distance_m: Math.hypot(...coastalLocalVector([point[0], point[1]], endpoint)),
        visual_guide_direction: direction,
        estimated: true,
        direction_unresolved: true,
        ...(!manual && { automatic_shore_proposal: true, delta_m: null, photo_interpretation: false }),
        marked_pending_reason: reason,
        method_url: manual ? comparisonUrl : proposalUrl,
      },
    };
  });
  return { ...reviewed, layer: { ...reviewed.layer, features: guides } };
}
