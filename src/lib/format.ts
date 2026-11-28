import * as jalaali from "jalaali-js";

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function toEnglishDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}

export function toPersianDigits(value: string) {
  return value.replace(/[0-9]/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

export function persianDateText(value: string) {
  return value.replace(/\d{4}\/\d{2}(?:\/\d{2})?/g, (date) => toPersianDigits(date));
}

export function todayJalali() {
  const now = new Date();
  const j = jalaali.toJalaali(now);
  return `${j.jy}/${String(j.jm).padStart(2, "0")}/${String(j.jd).padStart(2, "0")}`;
}

export function jalaliMeta(dateStr?: string) {
  if (!dateStr) return null;
  const [y, m, d] = toEnglishDigits(dateStr).split("/").map(Number);
  if (!y || !m || !d || !jalaali.isValidJalaaliDate(y, m, d)) return null;
  const isLeap = jalaali.isLeapJalaaliYear(y);
  let dayOfYear = d;
  for (let month = 1; month < m; month += 1) {
    dayOfYear += jalaali.jalaaliMonthLength(y, month);
  }
  return {
    isLeap,
    yearLength: isLeap ? 366 : 365,
    dayOfYear,
    year: y,
  };
}

export const STATUS_LABEL: Record<string, string> = {
  PRESENT: "حاضر",
  ABSENT: "غایب",
  DELAY: "تأخیر",
  RUSH: "تعجیل",
};

export const JUST_LABEL: Record<string, string> = {
  SICKNESS: "استعلاجی",
  PARENT_REQUEST: "هماهنگی والدین",
  MANAGER_REQUEST: "درخواست مدیریت / مأموریت",
  OTHER: "سایر",
};

export const EXCEPTION_LABEL: Record<string, string> = {
  HOLIDAY: "تعطیل رسمی",
  CLOSURE: "تعطیلی اضطراری",
};

export function fullName(person?: { firstName?: string; lastName?: string } | null) {
  if (!person) return "-";
  return `${person.firstName ?? ""} ${person.lastName ?? ""}`.trim() || "-";
}

function persianSortKey(value?: string | null) {
  return toEnglishDigits(value ?? "")
    .replace(/\u200c/g, "")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .trim();
}

export function compareByLastName(
  a?: { firstName?: string | null; lastName?: string | null } | null,
  b?: { firstName?: string | null; lastName?: string | null } | null,
) {
  const last = persianSortKey(a?.lastName).localeCompare(persianSortKey(b?.lastName), "fa");
  if (last) return last;
  return persianSortKey(a?.firstName).localeCompare(persianSortKey(b?.firstName), "fa");
}
