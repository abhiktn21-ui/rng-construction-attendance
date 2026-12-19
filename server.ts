import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  RNG_SITE_CONFIG,
  calculateHaversineMeters,
  getIstDateAndMonth,
} from './src/shared/geofence.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseConfigFile {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseProjectId(): string {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('Missing firebase-applet-config.json');
  }
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseConfigFile;
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not configured yet.');
  }
  return parsed.projectId;
}

const firebaseProjectId = loadFirebaseProjectId();
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseProjectId });
const adminAuth = getAuth(adminApp);

const SIGNING_SECRET =
  process.env.ATTENDANCE_SIGNING_SECRET && process.env.ATTENDANCE_SIGNING_SECRET.trim().length > 0
    ? process.env.ATTENDANCE_SIGNING_SECRET
    : crypto.randomBytes(32).toString('hex');

interface AuthenticatedRequest extends Request {
  firebaseUser?: DecodedIdToken;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      ok: false,
      error: 'UNAUTHORIZED',
      message: 'Missing Authorization Bearer token.',
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({
      ok: false,
      error: 'UNAUTHORIZED',
      message: 'Empty authentication token.',
    });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    next();
  } catch {
    res.status(401).json({
      ok: false,
      error: 'INVALID_TOKEN',
      message: 'Invalid or expired Firebase ID token.',
    });
  }
}

function parseCoordinates(body: unknown): {
  valid: boolean;
  lat?: number;
  lng?: number;
  accuracy?: number;
} {
  if (!body || typeof body !== 'object') {
    return { valid: false };
  }
  const record = body as Record<string, unknown>;
  const lat = typeof record.lat === 'number' ? record.lat : Number.NaN;
  const lng = typeof record.lng === 'number' ? record.lng : Number.NaN;
  const accuracy =
    typeof record.accuracy === 'number' && Number.isFinite(record.accuracy) && record.accuracy >= 0
      ? Math.round(record.accuracy * 10) / 10
      : 0;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { valid: false };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { valid: false };
  }
  return { valid: true, lat, lng, accuracy };
}

function signAttendancePayload(parts: string[]): string {
  return crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(parts.join('|'))
    .digest('hex')
    .slice(0, 48);
}

const MAX_ALLOWED_GPS_ACCURACY_METERS = 500;
const MAX_CHECKOUT_GPS_ACCURACY_METERS = 2000;
const GPS_ACCURACY_WARNING_METERS = 150;

function parseSiteBounds(body: unknown): {
  latitude: number;
  longitude: number;
  radiusMeters: number;
} {
  let latitude: number = RNG_SITE_CONFIG.latitude;
  let longitude: number = RNG_SITE_CONFIG.longitude;
  let radiusMeters: number = RNG_SITE_CONFIG.radiusMeters;

  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    if (
      typeof rec.siteLat === 'number' &&
      Number.isFinite(rec.siteLat) &&
      rec.siteLat >= -90 &&
      rec.siteLat <= 90 &&
      typeof rec.siteLng === 'number' &&
      Number.isFinite(rec.siteLng) &&
      rec.siteLng >= -180 &&
      rec.siteLng <= 180
    ) {
      latitude = rec.siteLat;
      longitude = rec.siteLng;
    }
    if (
      typeof rec.siteRadiusMeters === 'number' &&
      Number.isFinite(rec.siteRadiusMeters) &&
      rec.siteRadiusMeters >= 50 &&
      rec.siteRadiusMeters <= 5000
    ) {
      radiusMeters = Math.round(rec.siteRadiusMeters);
    }
  }

  return { latitude, longitude, radiusMeters };
}

function resolveAllowedOrigins(): Set<string> {
  const origins = new Set<string>([
    'https://localhost',
    'http://localhost',
    'http://localhost:3000',
    'capacitor://localhost',
    'http://10.0.2.2:3000',
  ]);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  return origins;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '64kb' }));

  const allowedOrigins = resolveAllowedOrigins();
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'rng-construction-attendance',
      serverTimeIso: new Date().toISOString(),
    });
  });

  app.get('/api/site-config', (_req, res) => {
    const now = new Date();
    const ist = getIstDateAndMonth(now);
    res.json({
      ok: true,
      site: RNG_SITE_CONFIG,
      serverTimeIso: now.toISOString(),
      istDate: ist.date,
      istMonth: ist.month,
    });
  });

  app.post('/api/attendance/validate-check-in', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const coords = parseCoordinates(req.body);
    if (!coords.valid || coords.lat === undefined || coords.lng === undefined) {
      res.status(400).json({
        ok: false,
        error: 'INVALID_COORDINATES',
        message: 'Valid GPS latitude and longitude are required.',
      });
      return;
    }

    const accuracy = coords.accuracy ?? 0;
    if (accuracy > MAX_ALLOWED_GPS_ACCURACY_METERS) {
      res.status(400).json({
        ok: false,
        error: 'POOR_GPS_ACCURACY',
        accuracy,
        message: `GPS accuracy (±${accuracy}m) is too poor for site verification. Move to an open area and retry (<= ${MAX_ALLOWED_GPS_ACCURACY_METERS}m required).`,
      });
      return;
    }

    const siteBounds = parseSiteBounds(req.body);
    const uid = req.firebaseUser!.uid;
    const distanceMeters = calculateHaversineMeters(
      coords.lat,
      coords.lng,
      siteBounds.latitude,
      siteBounds.longitude
    );
    const withinGeofence = distanceMeters <= siteBounds.radiusMeters;
    const now = new Date();
    const serverTimeIso = now.toISOString();
    const { date, month } = getIstDateAndMonth(now);

    if (!withinGeofence) {
      res.status(403).json({
        ok: false,
        withinGeofence: false,
        error: 'OUTSIDE_GEOFENCE',
        distanceMeters,
        radiusMeters: siteBounds.radiusMeters,
        date,
        month,
        serverTimeIso,
        message: `You are ${distanceMeters}m away from the site. Check-in requires being within ${siteBounds.radiusMeters}m.`,
      });
      return;
    }

    const signature = signAttendancePayload([
      uid,
      'check-in',
      date,
      coords.lat.toFixed(6),
      coords.lng.toFixed(6),
      String(distanceMeters),
      serverTimeIso,
    ]);

    res.json({
      ok: true,
      withinGeofence: true,
      siteId: RNG_SITE_CONFIG.siteId,
      distanceMeters,
      radiusMeters: siteBounds.radiusMeters,
      accuracy,
      accuracyWarning: accuracy > GPS_ACCURACY_WARNING_METERS,
      lat: coords.lat,
      lng: coords.lng,
      date,
      month,
      serverTimeIso,
      signature,
    });
  });

  app.post('/api/attendance/validate-check-out', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const coords = parseCoordinates(req.body);
    if (!coords.valid || coords.lat === undefined || coords.lng === undefined) {
      res.status(400).json({
        ok: false,
        error: 'INVALID_COORDINATES',
        message: 'Valid GPS latitude and longitude are required.',
      });
      return;
    }

    const accuracy = coords.accuracy ?? 0;
    if (accuracy > MAX_CHECKOUT_GPS_ACCURACY_METERS) {
      res.status(400).json({
        ok: false,
        error: 'POOR_GPS_ACCURACY',
        accuracy,
        message: `GPS accuracy (±${accuracy}m) is too low to record location. Move briefly to a clearer area and retry.`,
      });
      return;
    }

    // Check-out is permitted from any location (no geofence distance rejection).
    const siteBounds = parseSiteBounds(req.body);
    const uid = req.firebaseUser!.uid;
    const distanceMeters = calculateHaversineMeters(
      coords.lat,
      coords.lng,
      siteBounds.latitude,
      siteBounds.longitude
    );
    const withinGeofence = distanceMeters <= siteBounds.radiusMeters;
    const now = new Date();
    const serverTimeIso = now.toISOString();
    const { date, month } = getIstDateAndMonth(now);

    let hoursWorked = 8;
    const bodyRecord = req.body as Record<string, unknown>;
    if (typeof bodyRecord.checkInTime === 'string') {
      const parsedIn = Date.parse(bodyRecord.checkInTime);
      if (Number.isFinite(parsedIn) && parsedIn <= now.getTime()) {
        hoursWorked = Math.round(((now.getTime() - parsedIn) / 3600000) * 100) / 100;
      }
    }

    const recommendedStatus = hoursWorked < 4 ? 'half_day' : 'present';
    const signature = signAttendancePayload([
      uid,
      'check-out',
      date,
      coords.lat.toFixed(6),
      coords.lng.toFixed(6),
      String(distanceMeters),
      serverTimeIso,
    ]);

    res.json({
      ok: true,
      withinGeofence,
      siteId: RNG_SITE_CONFIG.siteId,
      distanceMeters,
      radiusMeters: siteBounds.radiusMeters,
      accuracy,
      accuracyWarning: accuracy > GPS_ACCURACY_WARNING_METERS,
      lat: coords.lat,
      lng: coords.lng,
      date,
      month,
      serverTimeIso,
      hoursWorked,
      recommendedStatus,
      signature,
    });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`RNG CONSTRUCTION ATTENDANCE server listening on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
