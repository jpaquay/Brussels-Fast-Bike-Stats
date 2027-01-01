import type { StationCoordinates } from '../types';
import { BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../data/stations';

const EARTH_RADIUS_KM = 6371;

export function toRadians(degrees: number): number {
  if (typeof degrees !== 'number' || Number.isNaN(degrees)) return 0;
  return (degrees * Math.PI) / 180;
}

/**
 * Calculates the Haversine distance in kilometers between two coordinates.
 */
export function calculateDistanceKm(c1: StationCoordinates, c2: StationCoordinates): number {
  if (!c1 || !c2 || typeof c1.lat !== 'number' || typeof c1.lng !== 'number' ||
      typeof c2.lat !== 'number' || typeof c2.lng !== 'number' ||
      Number.isNaN(c1.lat) || Number.isNaN(c1.lng) || Number.isNaN(c2.lat) || Number.isNaN(c2.lng)) {
    return 0;
  }
  const dLat = toRadians(c2.lat - c1.lat);
  const dLng = toRadians(c2.lng - c1.lng);
  const lat1 = toRadians(c1.lat);
  const lat2 = toRadians(c2.lat);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Checks if a coordinate falls within the Brussels-Capital Region bounding box.
 */
export function isWithinBrusselsBounds(coord: StationCoordinates): boolean {
  if (!coord || typeof coord.lat !== 'number' || typeof coord.lng !== 'number' ||
      Number.isNaN(coord.lat) || Number.isNaN(coord.lng)) {
    return false;
  }
  return (
    coord.lat >= BRUSSELS_BOUNDS.minLat &&
    coord.lat <= BRUSSELS_BOUNDS.maxLat &&
    coord.lng >= BRUSSELS_BOUNDS.minLng &&
    coord.lng <= BRUSSELS_BOUNDS.maxLng
  );
}

/**
 * Calculates distance from Brussels central reference point.
 */
export function distanceFromBrusselsCenterKm(coord: StationCoordinates): number {
  return calculateDistanceKm(BRUSSELS_CENTER, coord);
}
