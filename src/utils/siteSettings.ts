import { doc, getDoc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { db } from '../firebase';
import { RNG_SITE_CONFIG, type SiteConfig } from '../shared/geofence';

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  siteId: RNG_SITE_CONFIG.siteId,
  companyName: RNG_SITE_CONFIG.companyName,
  siteName: RNG_SITE_CONFIG.siteName,
  latitude: RNG_SITE_CONFIG.latitude,
  longitude: RNG_SITE_CONFIG.longitude,
  radiusMeters: RNG_SITE_CONFIG.radiusMeters,
  timezone: RNG_SITE_CONFIG.timezone,
};

function normalizeSiteDoc(data: Record<string, unknown> | undefined): SiteConfig {
  if (!data) return DEFAULT_SITE_CONFIG;
  const lat =
    typeof data.latitude === 'number' && Number.isFinite(data.latitude)
      ? data.latitude
      : DEFAULT_SITE_CONFIG.latitude;
  const lng =
    typeof data.longitude === 'number' && Number.isFinite(data.longitude)
      ? data.longitude
      : DEFAULT_SITE_CONFIG.longitude;
  const rawRadius =
    typeof data.radiusMeters === 'number' && Number.isFinite(data.radiusMeters)
      ? data.radiusMeters
      : DEFAULT_SITE_CONFIG.radiusMeters;
  const radiusMeters = Math.min(5000, Math.max(50, Math.round(rawRadius)));
  const siteName =
    typeof data.siteName === 'string' && data.siteName.trim().length >= 2
      ? data.siteName.trim()
      : DEFAULT_SITE_CONFIG.siteName;
  const companyName =
    typeof data.companyName === 'string' && data.companyName.trim().length >= 2
      ? data.companyName.trim()
      : DEFAULT_SITE_CONFIG.companyName;

  return {
    siteId: DEFAULT_SITE_CONFIG.siteId,
    companyName,
    siteName,
    latitude: lat,
    longitude: lng,
    radiusMeters,
    timezone: DEFAULT_SITE_CONFIG.timezone,
  };
}

export async function loadLiveSiteSettings(): Promise<SiteConfig> {
  try {
    const snap = await getDoc(doc(db, 'site_settings', RNG_SITE_CONFIG.siteId));
    if (!snap.exists()) return DEFAULT_SITE_CONFIG;
    return normalizeSiteDoc(snap.data() as Record<string, unknown>);
  } catch {
    return DEFAULT_SITE_CONFIG;
  }
}

export function subscribeLiveSiteSettings(
  onUpdate: (site: SiteConfig) => void
): Unsubscribe {
  const ref = doc(db, 'site_settings', RNG_SITE_CONFIG.siteId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(DEFAULT_SITE_CONFIG);
        return;
      }
      onUpdate(normalizeSiteDoc(snap.data() as Record<string, unknown>));
    },
    () => {
      onUpdate(DEFAULT_SITE_CONFIG);
    }
  );
}
