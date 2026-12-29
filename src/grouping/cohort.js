'use strict';

// Kohort publikasi: minggu ISO (YYYY-Www) dan bulan (YYYY-MM) dalam UTC.

function toDate(value) {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

function isoWeek(dateInput) {
  const d = toDate(dateInput);
  if (!d) return null;
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  // Kamis pada minggu yang sama menentukan tahun ISO.
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function monthOf(dateInput) {
  const d = toDate(dateInput);
  if (!d) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function cohortsFor(publishedAt) {
  return { week: isoWeek(publishedAt), month: monthOf(publishedAt) };
}

module.exports = { isoWeek, monthOf, cohortsFor };
