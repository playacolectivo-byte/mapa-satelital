import type * as Leaflet from 'leaflet';

export type CoastalReference = { id: string; coordinate: [number, number] };

// Markers follow Leaflet's zoom animation without SVG clipping or switching
// between the overview and detail renderers. The analysis owns hit testing.
export function mountFixedCoastalReferences(
  map: Leaflet.Map, L: typeof Leaflet, references: readonly CoastalReference[],
) {
  const pane = map.getPane('coastal-fixed-reference') ?? map.createPane('coastal-fixed-reference');
  pane.style.zIndex = '647';
  pane.style.pointerEvents = 'none';
  const group = L.layerGroup().addTo(map);
  const icon = L.divIcon({ className: 'coastal-fixed-dot', iconSize: [12, 12], iconAnchor: [6, 6] });
  for (const { id, coordinate: [lng, lat] } of references) {
    const marker = L.marker([lat, lng], {
      icon, pane: 'coastal-fixed-reference', interactive: false, keyboard: false,
    }).addTo(group);
    marker.getElement()?.setAttribute('data-profile', id);
  }
  return () => { group.remove(); };
}
