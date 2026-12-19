import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { RNG_SITE_CONFIG } from '../shared/geofence';
import type { AttendanceRecord, Language } from '../types/attendance';
import { translateStatus, translateTrade } from '../i18n/translations';
import { calculateWorkingHours } from './employeeHelpers';

function formatShortTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('en-IN', {
    timeZone: RNG_SITE_CONFIG.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function exportAttendancePDF(
  records: AttendanceRecord[],
  periodLabel: string,
  lang: Language
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFillColor(11, 29, 58);
  doc.rect(0, 0, 297, 28, 'F');
  doc.setFillColor(245, 158, 11);
  doc.rect(0, 28, 297, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text('RNG CONSTRUCTION — ATTENDANCE REPORT', 14, 13);

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Site: ${RNG_SITE_CONFIG.siteName} (${RNG_SITE_CONFIG.latitude}, ${RNG_SITE_CONFIG.longitude} · Radius ${RNG_SITE_CONFIG.radiusMeters}m)`,
    14,
    21
  );
  doc.text(`Period: ${periodLabel}  |  Records: ${records.length}`, 283, 21, { align: 'right' });

  const counts = {
    present: records.filter((r) => r.status === 'present').length,
    half_day: records.filter((r) => r.status === 'half_day').length,
    absent: records.filter((r) => r.status === 'absent').length,
    leave: records.filter((r) => r.status === 'leave').length,
  };

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.text(
    `Summary:  Present: ${counts.present}   |   Half Day: ${counts.half_day}   |   Absent: ${counts.absent}   |   Leave: ${counts.leave}`,
    14,
    38
  );

  const body = records.map((r, index) => [
    String(index + 1),
    r.date,
    r.employeeId,
    r.employeeName,
    translateTrade(r.trade, lang),
    translateStatus(r.status, 'en'),
    formatShortTime(r.checkInTime),
    r.checkInDistanceM !== undefined ? `${r.checkInDistanceM} m` : '-',
    formatShortTime(r.checkOutTime),
    r.checkOutDistanceM !== undefined ? `${r.checkOutDistanceM} m` : '-',
    calculateWorkingHours(r.checkInTime, r.checkOutTime),
    r.notes || '-',
  ]);

  autoTable(doc, {
    startY: 43,
    head: [[
      '#',
      'Date',
      'Emp ID',
      'Employee Name',
      'Trade',
      'Status',
      'Check In',
      'In Dist',
      'Check Out',
      'Out Dist',
      'Hours',
      'Remarks',
    ]],
    body,
    styles: {
      fontSize: 8.5,
      cellPadding: 2.5,
    },
    headStyles: {
      fillColor: [11, 29, 58],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  const safePeriod = periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`RNG_Attendance_${safePeriod}.pdf`);
}

export function exportAttendanceExcel(
  records: AttendanceRecord[],
  periodLabel: string
) {
  const rows = records.map((r, index) => ({
    'Sr. No.': index + 1,
    Date: r.date,
    'Employee ID': r.employeeId,
    'Employee Name': r.employeeName,
    Trade: r.trade,
    Status: translateStatus(r.status, 'en'),
    'Check In (IST)': formatShortTime(r.checkInTime),
    'Check In Distance (m)': r.checkInDistanceM ?? '',
    'Check In Lat': r.checkInLat ?? '',
    'Check In Lng': r.checkInLng ?? '',
    'Check Out (IST)': formatShortTime(r.checkOutTime),
    'Check Out Distance (m)': r.checkOutDistanceM ?? '',
    'Working Hours': calculateWorkingHours(r.checkInTime, r.checkOutTime),
    'Marked By Role': r.markedByRole,
    Remarks: r.notes ?? '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 8 },
    { wch: 12 },
    { wch: 14 },
    { wch: 24 },
    { wch: 18 },
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
    { wch: 24 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Attendance');

  const safePeriod = periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(workbook, `RNG_Attendance_${safePeriod}.xlsx`);
}
