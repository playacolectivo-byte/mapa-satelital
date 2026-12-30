import type * as Leaflet from 'leaflet';

export type CoastalReference = { id: string; coordinate: [number, number] };

export function coastalDotRadius(zoom: number) {
  return Math.max(1.5, Math.min(6, zoom - 10));
}

// At overview scale leave room for the dot, without giving every small
// change the same length. Detail views always use the actual endpoint.
export function coastalBarPixels(pixels: number, zoom: number) {
  if (zoom > 16 || pixels <= 0) return pixels;
  return Math.max(pixels, coastalDotRadius(zoom) + 1 + pixels * .65);
}

// Markers follow Leaflet's zoom animation without SVG clipping or switching
// between the overview and detail renderers. The analysis owns hit testing.
export function mountFixedCoastalReferences(
  map: Leaflet.Map, L: typeof Leaflet, references: readonly CoastalReference[],
) {
  const pane = map.getPane('coastal-fixed-reference') ?? map.createPane('coastal-fixed-reference');
  pane.style.zIndex = '647';
  pane.style.pointerEvents = 'none';
  const resize = () => pane.style.setProperty('--dot-radius', coastalDotRadius(map.getZoom()) + 'px');
  resize();
  map.on('zoomend', resize);
  const group = L.layerGroup().addTo(map);
  const icon = L.divIcon({ className: 'coastal-fixed-dot', iconSize: [12, 12], iconAnchor: [6, 6] });
  for (const { id, coordinate: [lng, lat] } of references) {
    const marker = L.marker([lat, lng], {
      icon, pane: 'coastal-fixed-reference', interactive: false, keyboard: false,
    }).addTo(group);
    marker.getElement()?.setAttribute('data-profile', id);
  }
  return () => { map.off('zoomend', resize); group.remove(); };
}
