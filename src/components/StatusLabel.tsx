import React from 'react';
import { CalendarOff, CheckCircle2, Clock, HelpCircle, XCircle } from 'lucide-react';
import type { AttendanceStatus, Language } from '../types/attendance';
import { translateStatus } from '../i18n/translations';

interface StatusLabelProps {
  status: AttendanceStatus | 'unmarked';
  lang: Language;
}

export const StatusLabel: React.FC<StatusLabelProps> = ({ status, lang }) => {
  const label = translateStatus(status, lang);

  if (status === 'present') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'half_day') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <Clock className="w-4 h-4 shrink-0 text-amber-600" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'leave') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 whitespace-nowrap">
        <CalendarOff className="w-4 h-4 shrink-0 text-sky-600" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'absent') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap">
        <XCircle className="w-4 h-4 shrink-0 text-rose-600" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
      <HelpCircle className="w-4 h-4 shrink-0 text-slate-400" />
      <span>{label}</span>
    </span>
  );
};
