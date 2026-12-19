import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { translations } from '../i18n/translations';
import type { Language } from '../types/attendance';

const MAX_SELFIE_WIDTH = 320;
const MAX_BASE64_LENGTH = 95000;

export function isSafeImageSrc(src?: string | null): boolean {
  if (!src || typeof src !== 'string') return false;
  return (
    /^data:image\/(jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/.test(src) ||
    src.startsWith('https://')
  );
}

interface SelfieCameraModalProps {
  isOpen: boolean;
  mode: 'check-in' | 'check-out';
  lang: Language;
  onCancel: () => void;
  onCaptureComplete: (dataUrl: string) => void;
}

export const SelfieCameraModal: React.FC<SelfieCameraModalProps> = ({
  isOpen,
  mode,
  lang,
  onCancel,
  onCaptureComplete,
}) => {
  const t = translations[lang];
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [starting, setStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setPreviewDataUrl(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(t.cameraUnavailable);
      return;
    }

    setStarting(true);
    try {
      stopStream();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 480 },
          height: { ideal: 640 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err) {
      const name = (err as { name?: string })?.name ?? '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(t.cameraDenied);
      } else {
        setCameraError(t.cameraUnavailable);
      }
    } finally {
      setStarting(false);
    }
  }, [stopStream, t.cameraDenied, t.cameraUnavailable]);

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      setPreviewDataUrl(null);
      setCameraError(null);
      return;
    }
    void startCamera();
    return () => {
      stopStream();
    };
  }, [isOpen, startCamera, stopStream]);

  if (!isOpen) return null;

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError(t.cameraUnavailable);
      return;
    }

    setCompressing(true);
    try {
      const srcW = video.videoWidth;
      const srcH = video.videoHeight;
      const targetW = Math.min(MAX_SELFIE_WIDTH, srcW);
      const targetH = Math.round((srcH / srcW) * targetW);

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setCameraError(t.cameraUnavailable);
        return;
      }

      // Mirror horizontally to match front-camera preview
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, 0, 0, targetW, targetH);

      let quality = 0.62;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      while (dataUrl.length > MAX_BASE64_LENGTH && quality > 0.32) {
        quality -= 0.08;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }

      if (dataUrl.length > MAX_BASE64_LENGTH) {
        const smallW = 220;
        const smallH = Math.round((srcH / srcW) * smallW);
        canvas.width = smallW;
        canvas.height = smallH;
        const smallCtx = canvas.getContext('2d');
        if (smallCtx) {
          smallCtx.translate(smallW, 0);
          smallCtx.scale(-1, 1);
          smallCtx.drawImage(video, 0, 0, smallW, smallH);
          dataUrl = canvas.toDataURL('image/jpeg', 0.48);
        }
      }

      if (!isSafeImageSrc(dataUrl) || dataUrl.length > 118000) {
        setCameraError(t.cameraUnavailable);
        return;
      }

      stopStream();
      setPreviewDataUrl(dataUrl);
    } finally {
      setCompressing(false);
    }
  };

  const handleConfirm = () => {
    if (!previewDataUrl || !isSafeImageSrc(previewDataUrl)) return;
    stopStream();
    onCaptureComplete(previewDataUrl);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.selfieRequiredTitle}
    >
      <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden flex flex-col">
        <div className="bg-[#0B1D3A] text-white px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold truncate">
                {mode === 'check-in' ? t.checkInSelfieTitle : t.checkOutSelfieTitle}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">{t.selfieRequiredSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onCancel();
            }}
            className="min-h-[38px] min-w-[38px] rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
            aria-label={t.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="relative aspect-[3/4] w-full max-h-[360px] rounded-2xl bg-slate-900 overflow-hidden flex items-center justify-center border border-slate-200">
            {previewDataUrl ? (
              <img
                src={previewDataUrl}
                alt={t.selfiePreviewAlt}
                className="w-full h-full object-cover"
              />
            ) : cameraError ? (
              <div className="p-5 text-center space-y-3 text-white">
                <ShieldAlert className="w-10 h-10 text-amber-400 mx-auto" />
                <p className="text-xs leading-relaxed text-slate-200">{cameraError}</p>
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 text-xs font-bold text-slate-950"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{t.retryCamera}</span>
                </button>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover -scale-x-100"
                />
                {starting && (
                  <div className="absolute inset-0 bg-slate-900/70 flex flex-col items-center justify-center gap-2 text-white">
                    <RefreshCw className="w-6 h-6 animate-spin text-amber-400" />
                    <span className="text-xs font-medium">{t.startingCamera}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {previewDataUrl ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void startCamera()}
                className="min-h-[46px] flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{t.retakeSelfie}</span>
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="min-h-[46px] flex items-center justify-center gap-1.5 rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] text-xs font-bold text-white"
              >
                <CheckCircle2 className="w-4 h-4 text-amber-400" />
                <span>{t.useSelfie}</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onCancel();
                }}
                className="min-h-[46px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={starting || compressing || Boolean(cameraError)}
                onClick={handleCapture}
                className="min-h-[46px] flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-xs font-bold text-slate-950"
              >
                <Camera className="w-4 h-4" />
                <span>{compressing ? t.compressingSelfie : t.captureSelfie}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
