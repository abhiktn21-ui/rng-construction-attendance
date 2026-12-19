import React from 'react';
import { X } from 'lucide-react';
import { isSafeImageSrc } from './SelfieCameraModal';

interface SelfieLightboxProps {
  src: string | null;
  title?: string;
  meta?: string;
  onClose: () => void;
}

export const SelfieLightbox: React.FC<SelfieLightboxProps> = ({
  src,
  title,
  meta,
  onClose,
}) => {
  if (!src || !isSafeImageSrc(src)) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0B1D3A] text-white px-4 py-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-bold truncate">{title || 'Attendance Selfie'}</div>
            {meta && <div className="text-[11px] font-mono text-slate-300 truncate">{meta}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="bg-slate-900 flex items-center justify-center">
          <img
            src={src}
            alt={title || 'Attendance selfie'}
            className="w-full max-h-[70vh] object-contain"
          />
        </div>
      </div>
    </div>
  );
};
