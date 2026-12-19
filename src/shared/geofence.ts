export interface SiteConfig {
  siteId: string;
  companyName: string;
  siteName: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  timezone?: string;
}

export const RNG_SITE_CONFIG = {
  siteId: 'rng-main-site',
  companyName: 'RNG CONSTRUCTION',
  siteName: 'RNG Main Construction Site',
  latitude: 22.758538,
  longitude: 77.832840,
  radiusMeters: 500,
  timezone: 'Asia/Kolkata',
} as const;

export function calculateHaversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000; // Earth mean radius in meters
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function getIstDateAndMonth(dateInput: Date = new Date()): {
  date: string;
  month: string;
  timeFormatted: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: RNG_SITE_CONFIG.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(dateInput);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const year = get('year');
  const monthNum = get('month');
  const day = get('day');
  const hour = get('hour');
  const minute = get('minute');
  const second = get('second');

  return {
    date: `${year}-${monthNum}-${day}`,
    month: `${year}-${monthNum}`,
    timeFormatted: `${hour}:${minute}:${second}`,
  };
}
