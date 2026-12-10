/**
 * Import & Export data Excel (.xlsx / .xls) menggunakan SheetJS (dimuat dinamis via CDN)
 * dengan fallback CSV RFC-4180 bawaan agar tetap bekerja jika perangkat offline.
 *
 * Menjaga NISN 10 digit tetap sebagai teks sehingga angka 0 di depan tidak terpotong.
 */

import { formatTimeShort } from './dom.js';

const XLSX_CDN_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm';
let xlsxPromise = null;

async function loadXlsx() {
  if (!xlsxPromise) {
    xlsxPromise = import(XLSX_CDN_URL).catch((err) => {
      xlsxPromise = null;
      throw err;
    });
  }
  return xlsxPromise;
}

function normalizeHeader(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_.\-/]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function findColumnIndex(headers, aliases) {
  for (let i = 0; i < headers.length; i += 1) {
    if (aliases.includes(headers[i])) return i;
  }
  for (let i = 0; i < headers.length; i += 1) {
    if (aliases.some((alias) => headers[i].includes(alias))) return i;
  }
  return -1;
}

function csvSafeCell(value) {
  const str = String(value ?? '');
  const guarded = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n;]/.test(guarded)) {
    return `"${guarded.replaceAll('"', '""')}"`;
  }
  return guarded;
}

function parseCsvText(text) {
  const cleaned = text.replace(/^\uFEFF/, '');
  const firstLine = cleaned.split(/\r?\n/, 1)[0] || '';
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function normalizeRawNisn(rawCell) {
  let str = String(rawCell ?? '').trim();
  // Hapus tanda petik pembuka konvensi Excel ('0091234567)
  str = str.replace(/^'+/, '');
  // Jika berasal dari angka notasi ilmiah (mis. 9.1234567E+8)
  if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(str)) {
    const num = Number(str);
    if (Number.isFinite(num)) str = Math.round(num).toFixed(0);
  }
  // Hapus akhiran .0 jika Excel mengekspor integer sebagai float
  str = str.replace(/\.0+$/, '');
  return str.replace(/[\s.-]+/g, '');
}

/**
 * Membaca berkas .xlsx, .xls, atau .csv menjadi larik baris mentah { lineNumber, rawNisn, name, className }.
 */
export async function parseVoterSpreadsheet(file) {
  const lower = file.name.toLowerCase();
  let matrix = [];

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    matrix = parseCsvText(text);
  } else {
    let XLSX;
    try {
      XLSX = await loadXlsx();
    } catch {
      throw new Error(
        'Pustaka pembaca file Excel (.xlsx) membutuhkan koneksi internet saat pertama kali dipakai. Anda dapat menyimpan file Excel sebagai CSV (UTF-8) lalu import ulang.',
      );
    }
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array', raw: false });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('File Excel tidak memiliki lembar kerja (sheet).');
    }
    const sheet = workbook.Sheets[firstSheetName];
    matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  }

  // Cari baris header pertama yang tidak kosong
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(matrix.length, 15); i += 1) {
    const row = matrix[i] || [];
    const normalized = row.map(normalizeHeader);
    const hasNisn = findColumnIndex(normalized, ['nisn', 'no nisn', 'nomor nisn']) !== -1;
    const hasName = findColumnIndex(normalized, ['nama lengkap', 'nama siswa', 'nama', 'full name', 'name']) !== -1;
    if (hasNisn && hasName) {
      headerRowIdx = i;
      break;
    }
  }

  let nisnCol = 0;
  let nameCol = 1;
  let classCol = 2;
  let startRow = 0;

  if (headerRowIdx !== -1) {
    const headers = matrix[headerRowIdx].map(normalizeHeader);
    nisnCol = findColumnIndex(headers, ['nisn', 'no nisn', 'nomor nisn']);
    nameCol = findColumnIndex(headers, ['nama lengkap', 'nama siswa', 'nama', 'full name', 'name', 'peserta didik']);
    classCol = findColumnIndex(headers, ['kelas', 'rombel', 'class', 'tingkat']);
    startRow = headerRowIdx + 1;
  } else {
    const firstNonEmpty = matrix.findIndex((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''));
    if (firstNonEmpty === -1) {
      throw new Error('Berkas kosong — tidak ada data siswa yang ditemukan.');
    }
    startRow = firstNonEmpty;
  }

  const rawRows = [];
  for (let i = startRow; i < matrix.length; i += 1) {
    const row = matrix[i] || [];
    const rawNisn = normalizeRawNisn(row[nisnCol]);
    const name = String(row[nameCol] ?? '').trim().replace(/\s+/g, ' ');
    const className = classCol >= 0 ? String(row[classCol] ?? '').trim().replace(/\s+/g, ' ') : '';
    if (!rawNisn && !name && !className) continue;
    rawRows.push({
      lineNumber: i + 1,
      rawNisn,
      name,
      className: className || 'Umum',
    });
  }

  if (rawRows.length === 0) {
    throw new Error('Tidak ditemukan baris data siswa setelah baris judul kolom.');
  }

  return rawRows;
}

/**
 * Memvalidasi baris mentah terhadap ketentuan 10 digit NISN, duplikat file, dan data DPT yang ada.
 */
export function validateParsedVoters(rawRows, existingMap, { padShortNisn = false } = {}) {
  const validNew = [];
  const validUpdate = [];
  const errors = [];
  const seen = new Set();
  let padCandidateCount = 0;

  for (const row of rawRows) {
    let nisn = row.rawNisn;
    if (/^[0-9]{8,9}$/.test(nisn)) {
      padCandidateCount += 1;
      if (padShortNisn) {
        nisn = nisn.padStart(10, '0');
      }
    }

    if (!/^[0-9]{10}$/.test(nisn)) {
      errors.push(
        `Baris ${row.lineNumber}: NISN "${row.rawNisn || '(kosong)'}" harus tepat 10 digit angka.`,
      );
      continue;
    }
    if (row.name.length < 2) {
      errors.push(`Baris ${row.lineNumber} (NISN ${nisn}): Nama lengkap terlalu pendek atau kosong.`);
      continue;
    }
    if (seen.has(nisn)) {
      errors.push(`Baris ${row.lineNumber}: NISN ${nisn} duplikat di dalam file.`);
      continue;
    }
    seen.add(nisn);

    const record = {
      nisn,
      name: row.name.slice(0, 120),
      className: row.className.slice(0, 40) || 'Umum',
    };
    if (existingMap.has(nisn)) validUpdate.push(record);
    else validNew.push(record);
  }

  return {
    validNew,
    validUpdate,
    allValid: [...validNew, ...validUpdate],
    errors,
    padCandidateCount,
  };
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Mengunduh template DPT Excel dengan format kolom NISN sebagai teks (@) agar angka 0 aman.
 */
export async function downloadVoterTemplate() {
  const sampleRows = [
    ['NISN', 'Nama Lengkap', 'Kelas'],
    ['0091234567', 'Ahmad Fauzi Hidayat', 'X-1'],
    ['0102345678', 'Aulia Rahmawati', 'XI IPA 1'],
    ['0083456789', 'Muhammad Rizky Akbar', 'XII IPS 2'],
  ];

  try {
    const XLSX = await loadXlsx();
    const sheet = XLSX.utils.aoa_to_sheet(sampleRows);
    sheet['!cols'] = [{ wch: 16 }, { wch: 32 }, { wch: 14 }];
    // Format kolom A sebagai teks agar Excel mempertahankan leading zero
    for (let r = 1; r <= 600; r += 1) {
      const ref = `A${r}`;
      if (sheet[ref]) {
        sheet[ref].t = 's';
        sheet[ref].z = '@';
      }
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'DPT_OSIS_2027');
    XLSX.writeFile(wb, 'template-dpt-osis-2027.xlsx');
    return 'xlsx';
  } catch {
    const csv = `\uFEFF${sampleRows.map((r) => r.map(csvSafeCell).join(',')).join('\r\n')}`;
    triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'template-dpt-osis-2027.csv');
    return 'csv';
  }
}

/**
 * Mengekspor laporan lengkap 3 sheet (Rekap Suara, Data Pemilih DPT, Rekap Per Kelas) ke Excel.
 */
export async function exportElectionReport({ settings, candidates, tallies, voters }) {
  const sortedCandidates = [...candidates].sort((a, b) => a.number - b.number);
  const totalVotes = sortedCandidates.reduce((sum, c) => sum + (Number(tallies?.[c.id]) || 0), 0);
  const totalVoters = voters.length;
  const votedCount = voters.filter((v) => v.hasVoted).length;

  const summaryRows = [
    [settings?.title || 'Pemilihan Ketua & Wakil Ketua OSIS 2027'],
    ['Sekolah', settings?.schoolName || '-'],
    ['Diekspor pada', formatTimeShort(Date.now())],
    ['Total DPT', totalVoters],
    ['Sudah Memilih', votedCount],
    ['Belum Memilih', Math.max(0, totalVoters - votedCount)],
    ['Partisipasi (%)', totalVoters > 0 ? Number(((votedCount / totalVoters) * 100).toFixed(2)) : 0],
    [],
    ['No. Urut', 'Calon Ketua', 'Kelas Ketua', 'Calon Wakil', 'Kelas Wakil', 'Jumlah Suara', 'Persentase (%)'],
    ...sortedCandidates.map((c) => {
      const count = Number(tallies?.[c.id]) || 0;
      const pct = totalVotes > 0 ? Number(((count / totalVotes) * 100).toFixed(2)) : 0;
      return [
        String(c.number).padStart(2, '0'),
        c.ketuaName,
        c.ketuaClass,
        c.wakilName,
        c.wakilClass,
        count,
        pct,
      ];
    }),
  ];

  const sortedVoters = [...voters].sort((a, b) => {
    const cls = a.className.localeCompare(b.className, 'id', { numeric: true });
    return cls !== 0 ? cls : a.name.localeCompare(b.name, 'id');
  });

  const voterRows = [
    ['No', 'NISN', 'Nama Lengkap', 'Kelas', 'Status', 'Waktu Memilih'],
    ...sortedVoters.map((v, idx) => [
      idx + 1,
      v.nisn,
      v.name,
      v.className,
      v.hasVoted ? 'Sudah Memilih' : 'Belum Memilih',
      v.votedAt ? formatTimeShort(v.votedAt) : '-',
    ]),
  ];

  const byClass = new Map();
  for (const v of sortedVoters) {
    const entry = byClass.get(v.className) || { className: v.className, total: 0, voted: 0 };
    entry.total += 1;
    if (v.hasVoted) entry.voted += 1;
    byClass.set(v.className, entry);
  }
  const classRows = [
    ['Kelas', 'Total Siswa', 'Sudah Memilih', 'Belum Memilih', 'Partisipasi (%)'],
    ...[...byClass.values()].map((c) => [
      c.className,
      c.total,
      c.voted,
      c.total - c.voted,
      c.total > 0 ? Number(((c.voted / c.total) * 100).toFixed(2)) : 0,
    ]),
  ];

  const dateTag = new Date().toISOString().slice(0, 10);

  try {
    const XLSX = await loadXlsx();
    const wb = XLSX.utils.book_new();

    const s1 = XLSX.utils.aoa_to_sheet(summaryRows);
    s1['!cols'] = [{ wch: 14 }, { wch: 26 }, { wch: 14 }, { wch: 26 }, { wch: 14 }, { wch: 14 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, s1, 'Rekap Suara');

    const s2 = XLSX.utils.aoa_to_sheet(voterRows);
    s2['!cols'] = [{ wch: 6 }, { wch: 15 }, { wch: 30 }, { wch: 14 }, { wch: 16 }, { wch: 20 }];
    for (let r = 2; r <= voterRows.length; r += 1) {
      const ref = `B${r}`;
      if (s2[ref]) {
        s2[ref].t = 's';
        s2[ref].z = '@';
      }
    }
    XLSX.utils.book_append_sheet(wb, s2, 'Data Pemilih DPT');

    const s3 = XLSX.utils.aoa_to_sheet(classRows);
    s3['!cols'] = [{ wch: 16 }, { wch: 13 }, { wch: 15 }, { wch: 15 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, s3, 'Rekap Per Kelas');

    XLSX.writeFile(wb, `laporan-pemira-osis-2027-${dateTag}.xlsx`);
    return 'xlsx';
  } catch {
    const csv = `\uFEFF${voterRows.map((r) => r.map(csvSafeCell).join(',')).join('\r\n')}`;
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `dpt-pemira-osis-2027-${dateTag}.csv`,
    );
    return 'csv';
  }
}
