/** The town at a position, the closest one within 30 km, or the region around it. Null at sea. */
export function reverseGeocode(lat: number, lng: number): Promise<Place | null>
