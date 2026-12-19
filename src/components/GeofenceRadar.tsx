import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LocateFixed,
  MapPin,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { translations } from '../i18n/translations';
import { RNG_SITE_CONFIG, type SiteConfig } from '../shared/geofence';
import type { GeoPositionState, Language } from '../types/attendance';

interface GeofenceRadarProps {
  lang: Language;
  siteConfig?: SiteConfig;
  assignedSite?: string;
  geo: GeoPositionState | null;
  geoLoading: boolean;
  geoError: string | null;
  onRefreshGps: () => void;
}

export const GeofenceRadar: React.FC<GeofenceRadarProps> = ({
  lang,
  siteConfig,
  assignedSite,
  geo,
  geoLoading,
  geoError,
  onRefreshGps,
}) => {
  const t = translations[lang];
  const activeSite = siteConfig ?? RNG_SITE_CONFIG;
  const radius = activeSite.radiusMeters;
  const isPoorAccuracy = Boolean(geo && geo.accuracy > 150);

  // Plot user dot relative to center (80, 80) with ring radius 58 = configured site radius
  const maxVisualRadius = 58;
  const normalizedRatio = geo ? Math.min(geo.distanceMeters / radius, 1.32) : 0;
  const dotY = 80 - normalizedRatio * maxVisualRadius * 0.72;
  const dotX = 80 + normalizedRatio * maxVisualRadius * 0.45;

  return (
    <div className="rounded-2xl bg-[#0B1D3A] text-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-amber-400 truncate">
            {assignedSite?.trim() ? assignedSite : activeSite.siteName || t.siteLabel}
          </p>
          <p className="mt-0.5 font-mono text-xs text-slate-300 tabular-nums">
            {activeSite.latitude.toFixed(6)}, {activeSite.longitude.toFixed(6)} · {radius}
            {t.metersUnit}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefreshGps}
          disabled={geoLoading}
          className="min-h-[40px] flex items-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white transition-colors shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${geoLoading ? 'animate-spin' : ''}`} />
          <span>{t.refreshGps}</span>
        </button>
      </div>

      <div className="mt-4 flex items-center gap-4">
        <div className="w-28 h-28 shrink-0">
          <svg viewBox="0 0 160 160" className="w-full h-full" aria-hidden="true">
            <circle
              cx="80"
              cy="80"
              r="72"
              fill="#132B52"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="1"
            />
            <circle
              cx="80"
              cy="80"
              r="58"
              fill="rgba(245,158,11,0.08)"
              stroke="#F59E0B"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
            <circle
              cx="80"
              cy="80"
              r="28"
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1"
            />
            <circle cx="80" cy="80" r="6" fill="#F59E0B" />
            {geo && (
              <>
                <line
                  x1="80"
                  y1="80"
                  x2={dotX}
                  y2={dotY}
                  stroke={geo.withinGeofence ? '#34D399' : '#FB7185'}
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={dotX}
                  cy={dotY}
                  r="6"
                  fill={geo.withinGeofence ? '#10B981' : '#F43F5E'}
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              </>
            )}
          </svg>
        </div>

        <div className="flex-1 min-w-0 space-y-2">
          {geoLoading && !geo ? (
            <div className="flex items-center gap-2 text-sm text-amber-300">
              <LocateFixed className="w-4 h-4 shrink-0" />
              <span>{t.locatingGps}</span>
            </div>
          ) : geoError ? (
            <div className="space-y-2">
              <div className="text-xs text-rose-300 leading-relaxed flex items-start gap-2">
                <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{geoError}</span>
              </div>
              <button
                type="button"
                onClick={onRefreshGps}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 px-3 text-xs font-bold text-slate-950"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t.retryGps}</span>
              </button>
            </div>
          ) : geo ? (
            <>
              <div>
                <div className="text-xs text-slate-300">{t.yourDistance}</div>
                <div className="font-mono text-2xl font-bold tabular-nums text-white">
                  {geo.distanceMeters} {t.metersUnit}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                {geo.withinGeofence ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-emerald-300">
                      {t.insidePerimeter.replace('{radius}', String(radius))}
                    </span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span className="text-rose-300">
                      {t.outsidePerimeter.replace('{radius}', String(radius))}
                    </span>
                  </>
                )}
              </div>
              <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                {t.gpsAccuracy}: ±{geo.accuracy}m · {geo.lat.toFixed(5)}, {geo.lng.toFixed(5)}
              </div>
              {isPoorAccuracy && (
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  <span>
                    {t.poorGpsAccuracy} (±{geo.accuracy}m)
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{t.locatingGps}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
