import { geoArea, geoCentroid } from 'd3';
import countries from 'i18n-iso-countries';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import world from 'world-atlas/countries-50m.json';
import { countryName } from '../format';

export interface Country {
  iso: string | null;
  name: string;
  feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  anchor: [number, number];
}

// Petits pays absents ou minuscules à cette échelle : position de la capitale.
const FALLBACK: Record<string, [number, number]> = {
  SG: [103.82, 1.35], HK: [114.17, 22.32], MO: [113.54, 22.19], MC: [7.42, 43.74], LI: [9.55, 47.16], LU: [6.13, 49.61],
  MT: [14.45, 35.9], BH: [50.56, 26.07], VA: [12.45, 41.9], SM: [12.46, 43.94], AD: [1.52, 42.51],
};

// Point d'ancrage : centre de la plus grande partie du pays (la France sans la Guyane, etc.).
function anchorOf(f: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>): [number, number] {
  const g = f.geometry;
  if (g.type === 'Polygon') return geoCentroid(f);
  let best: GeoJSON.Polygon | null = null;
  let bestArea = -1;
  for (const coords of g.coordinates) {
    const poly: GeoJSON.Polygon = { type: 'Polygon', coordinates: coords };
    const a = geoArea(poly);
    if (a > bestArea) {
      bestArea = a;
      best = poly;
    }
  }
  return best ? geoCentroid(best) : geoCentroid(f);
}

export function loadCountries(): Country[] {
  const topo = world as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
  const fc = feature(topo, topo.objects.countries) as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { name: string }>;
  return fc.features.map((f) => {
    const iso = f.id !== undefined ? countries.numericToAlpha2(String(f.id).padStart(3, '0')) ?? null : null;
    return { iso, name: iso ? countryName(iso) : f.properties?.name ?? '', feature: f, anchor: (iso && FALLBACK[iso]) || anchorOf(f) };
  });
}

export function fallbackAnchor(iso: string): [number, number] | null {
  return FALLBACK[iso] ?? null;
}
