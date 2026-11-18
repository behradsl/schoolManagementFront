import * as jalaali from "jalaali-js";
import { toEnglishDigits } from "@/lib/format";

export type OccupiedSession = {
  teacherId: string;
  courseName: string;
  className: string;
  slotName: string;
  startTime: string;
  endTime: string;
  cycleDay: number;
  startDate: string;
  endDate: string;
  classCycleStart: string;
  startCycleDay: number;
  dayCount: number;
};

export type ClosedRange = { startDate: string; endDate: string };

type WindowTime = {
  cycleDay: number;
  startTime: string;
  endTime: string;
  startDate: string;
  endDate: string;
  classCycleStart: string;
  startCycleDay: number;
  dayCount: number;
};

function parseJalaliUtc(value?: string | null) {
  if (!value) return null;
  const match = toEnglishDigits(value).trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (!match) return null;
  const jy = Number(match[1]);
  const jm = Number(match[2]);
  const jd = Number(match[3]);
  if (!jalaali.isValidJalaaliDate(jy, jm, jd)) return null;
  const g = jalaali.toGregorian(jy, jm, jd);
  return new Date(Date.UTC(g.gy, g.gm - 1, g.gd));
}

function diffUtcDays(from: Date, to: Date) {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.round((b - a) / 86400000);
}

function cycleDayForDate(startDate: Date, startCycleDay: number, dayCount: number, date: Date) {
  const diff = diffUtcDays(startDate, date);
  if (diff < 0) return -1;
  return ((diff + startCycleDay - 1) % dayCount) + 1;
}

function clockTimesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart < bEnd && bStart < aEnd;
}

function sessionsClash(current: WindowTime, other: OccupiedSession, closed: Array<{ start: Date; end: Date }>) {
  if (!clockTimesOverlap(current.startTime, current.endTime, other.startTime, other.endTime)) return false;
  const currentStart = parseJalaliUtc(current.startDate);
  const currentEnd = parseJalaliUtc(current.endDate);
  const otherStart = parseJalaliUtc(other.startDate);
  const otherEnd = parseJalaliUtc(other.endDate);
  const cycleStartA = parseJalaliUtc(current.classCycleStart);
  const cycleStartB = parseJalaliUtc(other.classCycleStart);
  if (!currentStart || !currentEnd || !otherStart || !otherEnd || !cycleStartA || !cycleStartB) return false;
  const start = currentStart.getTime() > otherStart.getTime() ? currentStart : otherStart;
  const end = currentEnd.getTime() < otherEnd.getTime() ? currentEnd : otherEnd;
  if (start.getTime() > end.getTime()) return false;
  for (let time = start.getTime(); time <= end.getTime(); time += 86400000) {
    const closedDay = closed.some((row) => row.start.getTime() <= time && time <= row.end.getTime());
    if (closedDay) continue;
    const date = new Date(time);
    const dayA = cycleDayForDate(cycleStartA, current.startCycleDay, current.dayCount, date);
    const dayB = cycleDayForDate(cycleStartB, other.startCycleDay, other.dayCount, date);
    if (dayA === current.cycleDay && dayB === other.cycleDay) return true;
  }
  return false;
}

export function busyTeacherNotes(
  teacherId: string,
  current: WindowTime,
  sessions: OccupiedSession[],
  closedRanges: ClosedRange[],
) {
  const closed = closedRanges.flatMap((range) => {
    const start = parseJalaliUtc(range.startDate);
    const end = parseJalaliUtc(range.endDate);
    return start && end ? [{ start, end }] : [];
  });
  const notes: string[] = [];
  for (const session of sessions) {
    if (session.teacherId !== teacherId) continue;
    if (!sessionsClash(current, session, closed)) continue;
    const note = `${session.className} ${session.courseName}، ${session.slotName} ${session.startTime} تا ${session.endTime}`;
    if (!notes.includes(note)) notes.push(note);
  }
  return notes;
}
