"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, getStoredUser } from "@/lib/api";
import { Alert, Button, Input, Loading, Modal, PageHeader, Select, Textarea, useBusy } from "@/components/ui";
import { JalaliDatePicker } from "@/components/jalali-date-picker";
import { Pager, usePagedItems } from "@/components/pager";
import { includesQuery } from "@/lib/search";
import { compareByLastName, fullName, toPersianDigits, todayJalali } from "@/lib/format";
import { boundValue, boundsMessage, dailySeries, dependsOnPeriod, liveValues, rangeLabel, rangeWarning, samplesByFactor, type FormulaFactor } from "@/lib/grade-formula";

type Course = { classId: string; className: string; courseName: string };
type Factor = {
  id: string;
  name: string;
  description?: string | null;
  period: "DAILY" | "MONTHLY" | "OCCASIONAL";
  kind: "INPUT" | "CALCULATED";
  eventDates: string[];
  eventDateLocked?: boolean;
  minGrade: number | null;
  maxGrade: number | null;
  operation?: string | null;
  scaleToMax?: number | null;
  definedBy: "ADMIN" | "TEACHER";
  isDefault: boolean;
  managerFactorId?: string | null;
  teacherCalculated?: boolean;
  editable: boolean;
  canCalculate: boolean;
  sources: Array<{ sourceId: string; position: number; name: string }>;
};
type GradeCell = {
  value: number | null;
  count: number;
  calculated: boolean;
  editable: boolean;
  samples?: Array<{ periodKey: string; value: number }>;
};
type Sheet = {
  month: string;
  factors: Factor[];
  students: Array<{
    id: string;
    firstName: string;
    lastName: string;
    nationalCode: string;
    grades: Record<string, GradeCell>;
  }>;
};
type DailySheet = {
  dates: string[];
  date: string | null;
  factors: Factor[];
  students: Array<{
    id: string;
    firstName: string;
    lastName: string;
    nationalCode: string;
    grades: Record<string, number | null>;
  }>;
};
type FactorForm = {
  id?: string;
  name: string;
  description: string;
  period: "DAILY" | "MONTHLY" | "OCCASIONAL";
  kind: "INPUT" | "CALCULATED";
  eventDates: string[];
  minGrade: string;
  maxGrade: string;
  operation: string;
  scaleToMax: string;
  sourceIds: string[];
  classIds: string[];
  isDefault: boolean;
  managerLocked: boolean;
  teacherCalculated: boolean;
};

const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const KIND_LABEL = { INPUT: "ورودی", CALCULATED: "محاسباتی" };
const OP_LABEL: Record<string, string> = {
  SUM: "جمع",
  SUBTRACT: "تفریق",
  MULTIPLY: "ضرب",
  DIVIDE: "تقسیم",
  AVERAGE: "میانگین",
  SCALE: "تبدیل سقف",
  SUM_DAILY: "جمع نمره‌های روزانه در کل ماه",
  AVERAGE_DAILY: "میانگین نمره‌های روزانه در کل ماه",
  SUM_OCCASIONAL: "جمع نمره‌های موردی در کل ماه",
  AVERAGE_OCCASIONAL: "میانگین نمره‌های موردی در کل ماه",
};
const PERIOD_TITLE = { DAILY: "عوامل روزانه", OCCASIONAL: "عوامل موردی", MONTHLY: "عوامل ماهانه" };
const TWO_OPS = new Set(["SUBTRACT", "MULTIPLY", "DIVIDE"]);
const BATCH_OPS = new Set(["SUM_DAILY", "AVERAGE_DAILY", "SUM_OCCASIONAL", "AVERAGE_OCCASIONAL"]);
type Period = "DAILY" | "MONTHLY" | "OCCASIONAL";

function storedOperation(operation: string) {
  return operation.replace(/_(DAILY|OCCASIONAL)$/, "");
}

function batchSourcePeriod(operation: string): Period | null {
  if (operation.endsWith("_DAILY")) return "DAILY";
  if (operation.endsWith("_OCCASIONAL")) return "OCCASIONAL";
  return null;
}

function operatorChoices(period: Period) {
  const choices = ["SUM", "SUBTRACT", "MULTIPLY", "DIVIDE", "AVERAGE", "SCALE"];
  if (period === "MONTHLY") choices.push("SUM_DAILY", "AVERAGE_DAILY", "SUM_OCCASIONAL", "AVERAGE_OCCASIONAL");
  return choices;
}

function formulaSources(factors: Factor[], selfId: string | undefined, period: Period, operation: string) {
  const wanted = batchSourcePeriod(operation) ?? period;
  return factors.filter((factor) => factor.id !== selfId && factor.period === wanted);
}

function occasionalDrafts(data: Sheet, date: string) {
  const next: Record<string, string> = {};
  for (const student of data.students) {
    for (const factor of data.factors) {
      if (factor.period !== "OCCASIONAL" || factor.kind !== "INPUT" || !factor.eventDates.includes(date)) continue;
      const sample = student.grades[factor.id]?.samples?.find((item) => item.periodKey === date);
      next[`${factor.id}:${student.id}`] = sample ? String(sample.value) : "";
    }
  }
  return next;
}

function monthDates(factors: Factor[], month: string) {
  const dates = new Set<string>();
  for (const factor of factors) {
    if (factor.period !== "OCCASIONAL") continue;
    for (const date of factor.eventDates) {
      if (date.startsWith(`${month}/`)) dates.add(date);
    }
  }
  return [...dates].sort();
}

function draftNumber(raw: string | undefined) {
  if (raw == null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function uiOperation(factor: Factor, factors: Factor[]) {
  const operation = factor.operation ?? "";
  if (factor.period !== "MONTHLY" || (operation !== "SUM" && operation !== "AVERAGE") || !factor.sources.length) return operation;
  const periods = factor.sources.map((source) => factors.find((item) => item.id === source.sourceId)?.period);
  if (periods.every((item) => item === "DAILY")) return `${operation}_DAILY`;
  if (periods.every((item) => item === "OCCASIONAL")) return `${operation}_OCCASIONAL`;
  return operation;
}

const emptyForm = (): FactorForm => ({
  name: "",
  description: "",
  period: "DAILY",
  kind: "INPUT",
  eventDates: [],
  minGrade: "0",
  maxGrade: "20",
  operation: "AVERAGE",
  scaleToMax: "20",
  sourceIds: [],
  classIds: [],
  isDefault: false,
  managerLocked: false,
  teacherCalculated: false,
});

function WideDateEditor({
  factor,
  busy,
  onSave,
}: {
  factor: Factor;
  busy: boolean;
  onSave: (id: string, dates: string[]) => Promise<void>;
}) {
  const [dates, setDates] = useState(factor.eventDates);
  useEffect(() => setDates(factor.eventDates), [factor.eventDates]);
  return (
    <div className="mt-3">
      <DateListEditor dates={dates} onChange={setDates} label="تاریخ جدید" />
      <Button className="mt-2" variant="outline" disabled={busy || dates.length === 0} onClick={() => onSave(factor.id, dates)}>ثبت تاریخ‌ها</Button>
    </div>
  );
}

function DateListEditor({
  dates,
  onChange,
  label = "تاریخ",
}: {
  dates: string[];
  onChange: (dates: string[]) => void;
  label?: string;
}) {
  const [value, setValue] = useState("");
  function add() {
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(value) || dates.includes(value)) return;
    onChange([...dates, value].sort());
    setValue("");
  }
  return (
    <div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <JalaliDatePicker label={label} value={value} onChange={setValue} />
        </div>
        <Button type="button" variant="outline" onClick={add}>افزودن تاریخ</Button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {dates.map((date) => (
          <button key={date} type="button" className="rounded-md border border-line bg-paper px-2 py-1 text-sm" onClick={() => onChange(dates.filter((item) => item !== date))}>
            {toPersianDigits(date)} ×
          </button>
        ))}
      </div>
    </div>
  );
}

export default function GradesPage() {
  const today = todayJalali();
  const [year, monthNumber] = today.split("/");
  const [courses, setCourses] = useState<Course[]>([]);
  const [classId, setClassId] = useState("");
  const [courseName, setCourseName] = useState("");
  const [yearValue, setYearValue] = useState(year);
  const [monthValue, setMonthValue] = useState(monthNumber);
  const [entryMode, setEntryMode] = useState<"" | "DAILY" | "OCCASIONAL" | "MONTHLY">("");
  const [dailyDate, setDailyDate] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [daily, setDaily] = useState<DailySheet | null>(null);
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [form, setForm] = useState<FactorForm | null>(null);
  const [formMessage, setFormMessage] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const { error, success, loading, busy, loadData, run, setSuccess, setError } = useBusy(false);

  const month = `${yearValue}/${monthValue}`;
  const classes = useMemo(() => {
    const map = new Map<string, string>();
    for (const course of courses) map.set(course.classId, course.className);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "fa"));
  }, [courses]);
  const classCourses = courses.filter((course) => course.classId === classId);
  const sameCourseClasses = useMemo(() => {
    const map = new Map<string, string>();
    for (const course of courses) {
      if (course.courseName === courseName) map.set(course.classId, course.className);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "fa"));
  }, [courses, courseName]);
  const years = useMemo(() => {
    const current = Number(year);
    return [current - 1, current, current + 1].map(String);
  }, [year]);

  useEffect(() => {
    setIsAdmin(getStoredUser()?.role === "ADMIN");
  }, []);

  useEffect(() => {
    api<Course[]>("/grade-factors/courses")
      .then((rows) => {
        setCourses(rows);
        if (rows[0]) {
          setClassId(rows[0].classId);
          setCourseName(rows[0].courseName);
        }
      })
      .catch(() => undefined)
      .finally(() => undefined);
  }, []);

  useEffect(() => {
    setDailyDate("");
  }, [classId, courseName, month]);

  useEffect(() => {
    if (!classId || !courseName) {
      setSheet(null);
      setDaily(null);
      return;
    }
    loadData(async () => {
      const data = await api<Sheet>(`/grade-factors/sheet?classId=${classId}&courseName=${encodeURIComponent(courseName)}&month=${month}`);
      setSheet(data);
      if (entryMode === "OCCASIONAL") {
        const dates = monthDates(data.factors, month);
        const selected = dates.includes(dailyDate) ? dailyDate : dates[0] ?? "";
        if (selected !== dailyDate) setDailyDate(selected);
        setDrafts(occasionalDrafts(data, selected));
        setDaily(null);
        return data;
      }
      const dated = entryMode === "DAILY";
      if (!dated) {
        const next: Record<string, string> = {};
        for (const student of data.students) {
          for (const factor of data.factors) {
            if (factor.period !== "MONTHLY" || factor.kind !== "INPUT") continue;
            const cell = student.grades[factor.id];
            next[`${factor.id}:${student.id}`] = cell?.value == null ? "" : String(cell.value);
          }
        }
        setDrafts(next);
        setDaily(null);
      } else {
        const params = new URLSearchParams({ classId, courseName, month, period: entryMode });
        if (dailyDate) params.set("date", dailyDate);
        const daySheet = await api<DailySheet>(`/grade-factors/daily?${params.toString()}`);
        setDaily(daySheet);
        if (!dailyDate && daySheet.date) setDailyDate(daySheet.date);
        const next: Record<string, string> = {};
        for (const student of daySheet.students) {
          for (const factor of daySheet.factors) {
            const value = student.grades[factor.id];
            next[`${factor.id}:${student.id}`] = value == null ? "" : String(value);
          }
        }
        setDrafts(next);
      }
    }).catch(() => undefined);
  }, [classId, courseName, month, entryMode, dailyDate]);

  const entryFactors = useMemo(() => {
    const byKind = (items: Factor[]) => [...items].sort((a, b) => Number(a.kind === "CALCULATED") - Number(b.kind === "CALCULATED") || a.name.localeCompare(b.name, "fa"));
    if (entryMode === "DAILY") {
      const datedFactors = daily?.factors ?? [];
      const monthly = (sheet?.factors ?? []).filter((factor) => factor.period === "MONTHLY" && factor.kind === "CALCULATED" && dependsOnPeriod(factor, sheet?.factors ?? [], entryMode));
      return [...byKind(datedFactors), ...byKind(monthly)];
    }
    if (entryMode === "OCCASIONAL") {
      const datedFactors = (sheet?.factors ?? []).filter((factor) => factor.period === "OCCASIONAL" && factor.eventDates.includes(dailyDate));
      const monthly = (sheet?.factors ?? []).filter((factor) => factor.period === "MONTHLY" && factor.kind === "CALCULATED" && dependsOnPeriod(factor, sheet?.factors ?? [], entryMode));
      return [...byKind(datedFactors), ...byKind(monthly)];
    }
    if (entryMode === "MONTHLY") return byKind((sheet?.factors ?? []).filter((factor) => factor.period === "MONTHLY"));
    return [];
  }, [entryMode, daily, sheet]);
  const liveByStudent = useMemo(() => {
    const out: Record<string, Record<string, number | null>> = {};
    const asFormula = (factor: Factor): FormulaFactor => factor;
    if (entryMode === "MONTHLY" && sheet) {
      const factors = sheet.factors.map(asFormula);
      for (const student of sheet.students) {
        const numbers = new Map<string, number>();
        const inputSamples = new Map<string, Array<{ periodKey: string; value: number }>>();
        for (const factor of sheet.factors) {
          if ((factor.period === "DAILY" || factor.period === "OCCASIONAL") && factor.kind === "INPUT") {
            const saved = student.grades[factor.id]?.samples ?? [];
            if (saved.length) inputSamples.set(factor.id, saved);
          } else if (factor.period === "MONTHLY" && factor.kind === "INPUT") {
            const raw = drafts[`${factor.id}:${student.id}`] ?? "";
            const value = raw.trim() === "" ? null : Number(raw);
            if (value != null && !Number.isNaN(value)) numbers.set(factor.id, value);
          }
        }
        const samples = samplesByFactor(factors, inputSamples);
        const monthValues = liveValues(factors.filter((factor) => factor.period === "MONTHLY"), numbers, samples, "month", factors);
        out[student.id] = Object.fromEntries(monthValues);
      }
    }
    if (entryMode === "OCCASIONAL" && sheet && dailyDate) {
      const factors = sheet.factors.map(asFormula);
      for (const student of sheet.students) {
        const numbers = new Map<string, number>();
        const inputSamples = new Map<string, Array<{ periodKey: string; value: number }>>();
        for (const factor of sheet.factors) {
          if (factor.period === "DAILY" && factor.kind === "INPUT") {
            const saved = student.grades[factor.id]?.samples ?? [];
            if (saved.length) inputSamples.set(factor.id, saved);
            continue;
          }
          if (factor.period !== "OCCASIONAL" || factor.kind !== "INPUT") continue;
          const raw = drafts[`${factor.id}:${student.id}`] ?? "";
          const draft = raw.trim() === "" ? null : Number(raw);
          const editing = factor.eventDates.includes(dailyDate);
          const value = editing && draft != null && !Number.isNaN(draft) ? draft : null;
          const series = dailySeries(student.grades[factor.id]?.samples ?? [], editing ? dailyDate : null, editing ? value : null);
          if (editing && value != null) numbers.set(factor.id, value);
          if (series.length) inputSamples.set(factor.id, series);
        }
        const samples = samplesByFactor(factors, inputSamples);
        const dayValues = liveValues(factors.filter((factor) => factor.period === "OCCASIONAL"), numbers, samples, "day");
        const monthValues = liveValues(factors.filter((factor) => factor.period === "MONTHLY"), numbers, samples, "month", factors);
        out[student.id] = { ...Object.fromEntries(dayValues), ...Object.fromEntries(monthValues) };
      }
    }
    if (entryMode === "DAILY" && daily && sheet) {
      const factors = sheet.factors.map(asFormula);
      for (const student of daily.students) {
        const stored = sheet.students.find((item) => item.id === student.id);
        const numbers = new Map<string, number>();
        const inputSamples = new Map<string, Array<{ periodKey: string; value: number }>>();
        for (const factor of sheet.factors) {
          if (factor.period !== "DAILY" && factor.period !== "OCCASIONAL") {
            if (factor.period === "MONTHLY" && factor.kind === "INPUT") {
              const value = stored?.grades[factor.id]?.value;
              if (value != null) numbers.set(factor.id, value);
            }
            continue;
          }
          if (factor.kind !== "INPUT") continue;
          const editing = factor.period === "DAILY";
          const raw = drafts[`${factor.id}:${student.id}`] ?? "";
          const draft = raw.trim() === "" ? null : Number(raw);
          const value = editing && draft != null && !Number.isNaN(draft) ? draft : null;
          const series = dailySeries(stored?.grades[factor.id]?.samples ?? [], editing ? daily.date : null, editing ? value : null);
          if (editing && value != null) numbers.set(factor.id, value);
          if (!editing) {
            const saved = stored?.grades[factor.id]?.samples ?? [];
            if (saved.length) inputSamples.set(factor.id, saved);
            const sameDay = daily.date ? saved.find((sample) => sample.periodKey === daily.date) : undefined;
            if (sameDay) numbers.set(factor.id, sameDay.value);
          } else if (series.length) inputSamples.set(factor.id, series);
        }
        const samples = samplesByFactor(factors, inputSamples);
        const dayValues = liveValues(factors.filter((factor) => factor.period === entryMode), numbers, samples, "day");
        const monthValues = liveValues(factors.filter((factor) => factor.period === "MONTHLY"), numbers, samples, "month", factors);
        out[student.id] = { ...Object.fromEntries(dayValues), ...Object.fromEntries(monthValues) };
      }
    }
    return out;
  }, [entryMode, sheet, daily, drafts, dailyDate]);
  const students = useMemo(() => {
    const rows = entryMode === "DAILY" ? [...(daily?.students ?? [])] : [...(sheet?.students ?? [])];
    return rows.sort(compareByLastName).filter((row) => includesQuery(query, row.firstName, row.lastName, row.nationalCode));
  }, [entryMode, sheet, daily, query]);
  const paged = usePagedItems(students, `${classId}:${courseName}:${month}:${query}`);

  function closeForm() {
    setForm(null);
    setFormMessage("");
  }

  function openCreate() {
    const period: Period = entryMode === "MONTHLY" || entryMode === "OCCASIONAL" ? entryMode : "DAILY";
    setFormMessage("");
    setForm({ ...emptyForm(), period, classIds: classId ? [classId] : [] });
  }

  function openEdit(factor: Factor) {
    const operation = uiOperation(factor, sheet?.factors ?? []) || "AVERAGE";
    const allowed = formulaSources(sheet?.factors ?? [], factor.id, factor.period, operation);
    setFormMessage("");
    setForm({
      id: factor.id,
      name: factor.name,
      description: factor.description ?? "",
      period: factor.period,
      kind: factor.kind,
      eventDates: factor.eventDates ?? [],
      minGrade: factor.minGrade == null ? "" : String(factor.minGrade),
      maxGrade: factor.maxGrade == null ? "" : String(factor.maxGrade),
      operation,
      scaleToMax: factor.scaleToMax == null ? "20" : String(factor.scaleToMax),
      sourceIds: [...factor.sources]
        .sort((a, b) => a.position - b.position)
        .map((source) => source.sourceId)
        .filter((id) => allowed.some((item) => item.id === id))
        .slice(0, BATCH_OPS.has(operation) ? 1 : undefined),
      classIds: [classId],
      isDefault: factor.isDefault,
      managerLocked: false,
      teacherCalculated: false,
    });
  }

  function openCalculate(factor: Factor) {
    const operation = factor.teacherCalculated ? (uiOperation(factor, sheet?.factors ?? []) || "AVERAGE") : "AVERAGE";
    const allowed = formulaSources(sheet?.factors ?? [], factor.id, factor.period, operation);
    setForm({
      id: factor.id,
      name: factor.name,
      description: factor.description ?? "",
      period: factor.period,
      kind: factor.teacherCalculated ? factor.kind : "CALCULATED",
      eventDates: factor.eventDates ?? [],
      minGrade: factor.minGrade == null ? "" : String(factor.minGrade),
      maxGrade: factor.maxGrade == null ? "" : String(factor.maxGrade),
      operation,
      scaleToMax: factor.scaleToMax == null ? "20" : String(factor.scaleToMax),
      sourceIds: factor.teacherCalculated
        ? [...factor.sources].sort((a, b) => a.position - b.position).map((source) => source.sourceId).filter((id) => allowed.some((item) => item.id === id))
        : [],
      classIds: [classId],
      isDefault: factor.isDefault,
      managerLocked: true,
      teacherCalculated: Boolean(factor.teacherCalculated),
    });
  }

  async function reload() {
    if (!classId || !courseName) return;
    const data = await api<Sheet>(`/grade-factors/sheet?classId=${classId}&courseName=${encodeURIComponent(courseName)}&month=${month}`);
    setSheet(data);
    if (entryMode === "OCCASIONAL") setDrafts(occasionalDrafts(data, dailyDate));
  }

  async function saveFactor() {
    if (!form || !classId || !courseName) return;
    const allowedIds = new Set(formulaSources(sheet?.factors ?? [], form.id, form.period, form.operation).map((factor) => factor.id));
    const chosenIds = form.sourceIds.filter((sourceId) => sourceId && allowedIds.has(sourceId));
    const sources = form.kind === "CALCULATED"
      ? (BATCH_OPS.has(form.operation) ? chosenIds.slice(0, 1) : chosenIds).map((sourceId, position) => ({ sourceId, position }))
      : [];
    const body = {
      classId,
      courseName,
      name: form.name,
      description: form.description,
      period: form.isDefault ? "MONTHLY" : form.period,
      eventDates: form.period === "OCCASIONAL" ? form.eventDates : [],
      kind: form.kind,
      minGrade: boundValue(form.minGrade),
      maxGrade: boundValue(form.maxGrade),
      operation: form.kind === "CALCULATED" ? storedOperation(form.operation) : undefined,
      scaleToMax: form.kind === "CALCULATED" && form.operation === "SCALE" ? Number(form.scaleToMax) : undefined,
      sources,
    };
    if (!form.name.trim()) {
      setFormMessage("نام عامل را وارد کنید");
      return;
    }
    const bounds = boundsMessage(form.kind, form.minGrade, form.maxGrade);
    if (bounds) {
      setFormMessage(bounds);
      return;
    }
    if (form.period === "OCCASIONAL" && form.eventDates.length === 0) {
      setFormMessage("حداقل یک تاریخ برای عامل موردی این کلاس و درس وارد کنید");
      return;
    }
    const editing = Boolean(form.id);
    setFormMessage("");
    try {
      const saved = await run(async () => {
        if (form.id) {
          await api(`/grade-factors/${form.id}`, { method: "PATCH", body: JSON.stringify(body) });
          return null;
        }
        return api<{ appliedClasses?: string[] }>("/grade-factors", {
          method: "POST",
          body: JSON.stringify({
            ...body,
            classIds: form.classIds.filter((id) => id !== classId),
          }),
        });
      });
      if (!saved && !editing) return;
      setForm(null);
      await reload();
      const applied = saved?.appliedClasses ?? [];
      setSuccess(applied.length > 1 ? `عامل برای ${applied.length} کلاس ذخیره شد: ${applied.join("، ")}` : editing ? "عامل ویرایش شد" : "عامل ذخیره شد");
    } catch (caught) {
      setError("");
      setFormMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  async function saveEventDates(id: string, eventDates: string[]) {
    if (!eventDates.length) return;
    try {
      await run(async () => {
        await api(`/grade-factors/${id}/event-dates`, { method: "PATCH", body: JSON.stringify({ eventDates }) });
        await reload();
      }, "تاریخ‌های عامل موردی ثبت شد");
    } catch {
      return;
    }
  }

  async function removeFactor(factor: Factor) {
    await run(async () => {
      await api(`/grade-factors/${factor.id}`, { method: "DELETE" });
      await reload();
    }, "عامل حذف شد");
  }

  function gradeValue(factor: Factor, studentId: string) {
    if (factor.kind === "CALCULATED") return liveByStudent[studentId]?.[factor.id] ?? null;
    const raw = drafts[`${factor.id}:${studentId}`] ?? "";
    if (raw.trim() === "") return null;
    const value = Number(raw);
    return Number.isNaN(value) ? null : value;
  }

  async function saveFactorGrades(factor: Factor, periodKey: string, students: Array<{ id: string }>) {
    await api("/grade-factors/entries", {
      method: "PUT",
      body: JSON.stringify({
        factorId: factor.id,
        periodKey,
        entries: students.map((student) => ({ studentId: student.id, value: gradeValue(factor, student.id) })),
      }),
    });
  }

  async function saveGrades() {
    if (entryMode === "OCCASIONAL") {
      if (!sheet) return;
      await run(async () => {
        for (const factor of entryFactors) {
          const periodKey = factor.period === "MONTHLY" ? month : dailyDate;
          if (!periodKey) continue;
          await saveFactorGrades(factor, periodKey, sheet.students);
        }
        await reload();
      }, "نمره‌ها ذخیره شد");
      return;
    }
    if (entryMode === "DAILY") {
      if (!daily?.date) return;
      const students = daily.students;
      await run(async () => {
        for (const factor of entryFactors) {
          await saveFactorGrades(factor, factor.period === "MONTHLY" ? month : daily.date!, students);
        }
        await reload();
      }, "نمره‌ها ذخیره شد");
      return;
    }
    if (!sheet) return;
    await run(async () => {
      for (const factor of entryFactors) {
        await saveFactorGrades(factor, month, sheet.students);
      }
      await reload();
    }, "نمره‌ها ذخیره شد");
  }

  const otherFactors = form?.kind === "CALCULATED"
    ? formulaSources(sheet?.factors ?? [], form.id, form.period, form.operation)
    : [];
  const managedFactors = (sheet?.factors ?? []).filter((factor) => !entryMode || factor.period === entryMode);
  const factorGroups = (["DAILY", "OCCASIONAL", "MONTHLY"] as const).map((period) => ({
    period,
    title: PERIOD_TITLE[period],
    items: managedFactors
      .filter((factor) => factor.period === period)
      .sort((a, b) => Number(a.kind === "CALCULATED") - Number(b.kind === "CALCULATED") || a.name.localeCompare(b.name, "fa")),
  })).filter((group) => group.items.length > 0);

  return (
    <div>
      <PageHeader
        title="عوامل نمره"
        subtitle="مدیر عوامل کارنامه را تعریف می‌کند. دبیر فقط مقدار عامل ورودی مدیر را وارد می‌کند و می‌تواند همان را محاسباتی کند. عامل محاسباتی مدیر قابل تغییر نیست."
        actions={
          <>
            {isAdmin && <Button asChild variant="outline"><Link href="/manager-factors">عوامل مدیر</Link></Button>}
            {!isAdmin && <Button onClick={openCreate} disabled={!classId || !courseName}>عامل جدید</Button>}
          </>
        }
      />
      <Alert message={error} />
      {success && <Alert message={success} type="success" />}
      {loading && !sheet ? <Loading /> : null}
      <div className="official-card mb-4 grid gap-3 rounded-md p-4 md:grid-cols-5">
        <Select
          label="کلاس"
          value={classId}
          onChange={(event) => {
            const next = event.target.value;
            setClassId(next);
            const first = courses.find((course) => course.classId === next);
            setCourseName(first?.courseName ?? "");
          }}
        >
          {classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
        <Select label="درس" value={courseName} onChange={(event) => setCourseName(event.target.value)}>
          {classCourses.map((course) => <option key={course.courseName} value={course.courseName}>{course.courseName}</option>)}
        </Select>
        <Select label="سال" value={yearValue} onChange={(event) => setYearValue(event.target.value)}>
          {years.map((item) => <option key={item} value={item}>{toPersianDigits(item)}</option>)}
        </Select>
        <Select label="ماه" value={monthValue} onChange={(event) => setMonthValue(event.target.value)}>
          {MONTHS.map((label, index) => {
            const value = String(index + 1).padStart(2, "0");
            return <option key={value} value={value}>{label}</option>;
          })}
        </Select>
        <Select label="نوع ثبت نمره" value={entryMode} onChange={(event) => setEntryMode(event.target.value as "" | "DAILY" | "OCCASIONAL" | "MONTHLY")}>
          <option value="">انتخاب کنید</option>
          <option value="DAILY">روزانه</option>
          <option value="OCCASIONAL">موردی</option>
          <option value="MONTHLY">ماهانه</option>
        </Select>
      </div>
      {!courses.length && !loading && <p className="text-sm text-muted">درسی برای ثبت نمره پیدا نشد.</p>}
      {sheet && (
        <>
          <div className="mb-4 space-y-4">
            {factorGroups.map((group) => (
              <section key={group.period}>
                <h2 className="mb-2 text-sm font-bold text-navy">{group.title}</h2>
                <div className="grid gap-3 md:grid-cols-2">
                  {group.items.map((factor) => (
                    <div key={factor.id} className="official-card rounded-md p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-bold text-navy">{factor.name}</div>
                          <div className="mt-1 text-xs text-muted">
                            {KIND_LABEL[factor.kind]} · {rangeLabel(factor.minGrade, factor.maxGrade)}
                            {factor.teacherCalculated ? " · محاسبه دبیر" : factor.definedBy === "ADMIN" ? " · عامل مدیر" : " · دبیر"}
                          </div>
                        </div>
                        {(factor.editable || factor.canCalculate) && (
                          <div className="flex gap-2">
                            {factor.editable && <Button variant="outline" onClick={() => openEdit(factor)}>ویرایش</Button>}
                            {factor.canCalculate && <Button variant="outline" onClick={() => openCalculate(factor)}>{factor.teacherCalculated ? "ویرایش فرمول" : "محاسباتی کردن"}</Button>}
                            {factor.editable && !factor.isDefault && <Button variant="outline" onClick={() => removeFactor(factor)}>حذف</Button>}
                          </div>
                        )}
                      </div>
                      {factor.period === "OCCASIONAL" && (
                        factor.eventDateLocked ? (
                          <p className="mt-2 text-sm">تاریخ‌های این کلاس و درس: {factor.eventDates.map(toPersianDigits).join("، ") || "ثبت نشده"}</p>
                        ) : factor.managerFactorId ? (
                          <WideDateEditor factor={factor} busy={busy} onSave={saveEventDates} />
                        ) : (
                          <p className="mt-2 text-sm">تاریخ‌های این کلاس و درس: {factor.eventDates.map(toPersianDigits).join("، ") || "در ویرایش عامل ثبت می‌شود"}</p>
                        )
                      )}
                      {factor.description && <p className="mt-2 text-sm">{factor.description}</p>}
                      {factor.kind === "CALCULATED" && (
                        <p className="mt-2 text-sm">
                          {OP_LABEL[uiOperation(factor, sheet.factors)] ?? factor.operation}
                          {factor.operation === "SCALE" ? ` تا ${factor.scaleToMax}` : ""}: {factor.sources.map((source) => source.name).join("، ") || "بدون عامل"}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
          {!entryMode && <p className="mb-3 text-sm text-muted">برای ثبت نمره، ابتدا روزانه، موردی یا ماهانه را انتخاب کنید.</p>}
          {entryMode && (
          <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {entryMode === "DAILY" && (
              <div className="w-full max-w-xs">
                <Select label="تاریخ جلسه" value={dailyDate} onChange={(event) => setDailyDate(event.target.value)}>
                  {(daily?.dates ?? []).map((item) => <option key={item} value={item}>{toPersianDigits(item)}</option>)}
                </Select>
              </div>
            )}
            {entryMode === "OCCASIONAL" && (
              <>
                <div className="w-full max-w-xs">
                  <Select label="تاریخ عامل موردی" value={dailyDate} onChange={(event) => setDailyDate(event.target.value)}>
                    {monthDates(sheet.factors, month).map((item) => <option key={item} value={item}>{toPersianDigits(item)}</option>)}
                  </Select>
                </div>
                <p className="w-full text-sm text-muted">عامل موردی می‌تواند چند تاریخ داشته باشد، مثلاً یک آزمون در هر هفته. نمره روزانه در هر جلسه معتبر این درس ثبت می‌شود.</p>
              </>
            )}
            <div className="max-w-sm flex-1">
              <Input placeholder="جستجو در دانش‌آموزان" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="جستجو در دانش‌آموزان" />
            </div>
            <Button onClick={saveGrades} disabled={busy || entryFactors.length === 0}>ذخیره نمره‌ها</Button>
          </div>
          {entryMode === "DAILY" && (daily?.dates.length ?? 0) === 0 && (
            <p className="mb-3 text-sm text-muted">در این ماه جلسه‌ای برای این درس ثبت نشده است.</p>
          )}
          {entryMode === "OCCASIONAL" && monthDates(sheet.factors, month).length === 0 && sheet.factors.some((factor) => factor.period === "OCCASIONAL") && (
            <p className="mb-3 text-sm text-muted">برای این عامل‌های موردی تاریخی در این ماه ثبت نشده است. تاریخ‌ها را به عامل اضافه کنید.</p>
          )}
          {entryFactors.some((factor) => factor.minGrade != null || factor.maxGrade != null) && (
            <p className="mb-2 text-xs text-muted">نمره کمتر از کمینه یا بیشتر از بیشینه با کادر قرمز نشان داده می‌شود و ذخیره می‌شود.</p>
          )}
          {entryFactors.length === 0 && !(entryMode === "OCCASIONAL" && (sheet?.factors ?? []).some((factor) => factor.period === "OCCASIONAL")) && (
            <p className="mb-3 text-sm text-muted">
              {entryMode === "DAILY" ? "عامل ورودی روزانه برای این درس تعریف نشده است." : entryMode === "OCCASIONAL" ? "عامل موردی برای این درس تعریف نشده است." : "عامل ماهانه برای این درس تعریف نشده است."}
            </p>
          )}
          <div className="official-card table-wrap rounded-md">
            <table className="data">
              <thead>
                <tr>
                  <th>دانش‌آموز</th>
                  {entryFactors.map((factor) => (
                    <th key={factor.id}>
                      {factor.name}
                      {factor.kind === "CALCULATED" ? " (محاسباتی)" : ""}
                      {factor.period === "OCCASIONAL" && dailyDate ? ` · ${toPersianDigits(dailyDate)}` : ""}
                      {factor.period !== entryMode ? ` · ${PERIOD_TITLE[factor.period].replace("عوامل ", "")}` : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paged.items.map((student) => (
                  <tr key={student.id}>
                    <td>{fullName(student)}</td>
                    {entryFactors.map((factor) => {
                      if (factor.kind === "INPUT" && factor.period === entryMode) {
                        return (
                          <td key={factor.id}>
                            <input
                              type="number"
                              step="0.01"
                              className={`w-24 rounded-md px-2 py-1 text-sm ${rangeWarning(factor, draftNumber(drafts[`${factor.id}:${student.id}`])) ? "border-2 border-red-600 bg-red-50 text-red-800" : "border border-line bg-white"}`}
                              title={rangeWarning(factor, draftNumber(drafts[`${factor.id}:${student.id}`])) || undefined}
                              value={drafts[`${factor.id}:${student.id}`] ?? ""}
                              onChange={(event) => setDrafts({ ...drafts, [`${factor.id}:${student.id}`]: event.target.value })}
                            />
                          </td>
                        );
                      }
                      const live = liveByStudent[student.id]?.[factor.id];
                      const stored = sheet?.students.find((item) => item.id === student.id)?.grades[factor.id];
                      if (factor.kind === "CALCULATED") {
                        const value = live != null ? live : stored?.value ?? null;
                        if (value == null) return <td key={factor.id}>-</td>;
                        const warning = rangeWarning(factor, value);
                        return (
                          <td key={factor.id}>
                            <span
                              className={warning ? "inline-block rounded-md border-2 border-red-600 bg-red-50 px-2 py-0.5 text-red-800" : undefined}
                              title={warning || undefined}
                            >
                              {value}
                            </span>
                          </td>
                        );
                      }
                      const datedInput = (factor.period === "DAILY" || factor.period === "OCCASIONAL") && factor.kind === "INPUT";
                      const text = stored?.value == null ? "-" : datedInput ? `${stored.value} (${stored.count})` : String(stored?.value);
                      return <td key={factor.id}>{text}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={paged.page} pageCount={paged.pageCount} from={paged.from} to={paged.to} total={paged.total} onPage={paged.setPage} />
          </>
          )}
        </>
      )}
      <Modal open={!!form} title={form?.teacherCalculated ? "ویرایش فرمول دبیر" : form?.managerLocked ? "محاسباتی کردن عامل مدیر" : form?.id ? "ویرایش عامل" : "عامل جدید"} message={formMessage} onClose={closeForm}>
        {form && (
          <div className="space-y-3">
            <Input label="نام" value={form.name} disabled={form.isDefault || form.managerLocked} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            <Textarea label="توضیح" value={form.description} disabled={form.managerLocked} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            <div className="grid gap-3 md:grid-cols-2">
              <Select
                label="دوره"
                value={form.period}
                disabled={form.isDefault || form.managerLocked}
                onChange={(event) => {
                  const period = event.target.value as FactorForm["period"];
                  const operation = period !== "MONTHLY" && BATCH_OPS.has(form.operation) ? storedOperation(form.operation) : form.operation;
                  const allowed = formulaSources(sheet?.factors ?? [], form.id, period, operation);
                  setForm({
                    ...form,
                    period,
                    operation,
                    sourceIds: form.sourceIds.filter((id) => allowed.some((factor) => factor.id === id)),
                  });
                }}
              >
                <option value="DAILY">روزانه</option>
                <option value="OCCASIONAL">موردی</option>
                <option value="MONTHLY">ماهانه</option>
              </Select>
              {form.period === "OCCASIONAL" && (
                form.managerLocked ? (
                  <p className="text-sm md:col-span-2">تاریخ‌های این کلاس و درس: {form.eventDates.map(toPersianDigits).join("، ") || "ثبت نشده"}</p>
                ) : (
                  <div className="md:col-span-2">
                    <DateListEditor dates={form.eventDates} onChange={(eventDates) => setForm({ ...form, eventDates })} label="تاریخ این کلاس و درس" />
                  </div>
                )
              )}
              <Select label="نوع" value={form.kind} disabled={form.managerLocked && !form.teacherCalculated} onChange={(event) => {
                const kind = event.target.value as FactorForm["kind"];
                setForm({
                  ...form,
                  kind,
                  minGrade: kind === "INPUT" && form.minGrade.trim() === "" ? "0" : form.minGrade,
                  maxGrade: kind === "INPUT" && form.maxGrade.trim() === "" ? "20" : form.maxGrade,
                });
              }}>
                <option value="INPUT">ورودی</option>
                <option value="CALCULATED">محاسباتی</option>
              </Select>
              <Input label={form.kind === "CALCULATED" ? "کمینه (اختیاری)" : "کمینه"} type="number" value={form.minGrade} disabled={form.managerLocked} onChange={(event) => setForm({ ...form, minGrade: event.target.value })} />
              <Input label={form.kind === "CALCULATED" ? "بیشینه (اختیاری)" : "بیشینه"} type="number" value={form.maxGrade} disabled={form.managerLocked} onChange={(event) => setForm({ ...form, maxGrade: event.target.value })} />
            </div>
            {form.kind === "CALCULATED" && (
              <>
                <p className="text-xs leading-6 text-muted">کمینه و بیشینه برای عامل محاسباتی اختیاری است. اگر وارد شود، نتیجه خارج از بازه ذخیره می‌شود و با کادر قرمز دیده می‌شود.</p>
                <Select label="عملگر" value={form.operation} onChange={(event) => setForm({ ...form, operation: event.target.value, sourceIds: [] })}>
                  {operatorChoices(form.period).map((id) => <option key={id} value={id}>{OP_LABEL[id]}</option>)}
                </Select>
                <p className="text-xs leading-6 text-muted">
                  {form.period === "DAILY"
                    ? "عامل روزانه فقط از عوامل روزانه محاسبه می‌شود. برای میانگین انتخاب یک عامل کافی است."
                    : form.period === "OCCASIONAL"
                      ? "عامل موردی فقط از عوامل موردی همان تاریخ محاسبه می‌شود. برای میانگین انتخاب یک عامل کافی است."
                      : BATCH_OPS.has(form.operation)
                        ? form.operation.endsWith("_OCCASIONAL")
                          ? "فقط یک عامل موردی انتخاب می‌شود. جمع یا میانگین نمره‌های همان عامل در کل ماه حساب می‌شود."
                          : "فقط یک عامل روزانه انتخاب می‌شود. جمع یا میانگین نمره‌های همان عامل در کل ماه حساب می‌شود."
                        : "میانگین ماهانه می‌تواند چند عامل ماهانه را با هم حساب کند. تفریق، تقسیم، ضرب و تبدیل سقف فقط بین عوامل ماهانه است."}
                </p>
                {form.operation === "SCALE" && (
                  <Input label="سقف جدید" type="number" value={form.scaleToMax} onChange={(event) => setForm({ ...form, scaleToMax: event.target.value })} />
                )}
                {form.operation === "SCALE" || BATCH_OPS.has(form.operation) ? (
                  <Select
                    label={form.operation.endsWith("_OCCASIONAL") ? "عامل موردی" : BATCH_OPS.has(form.operation) ? "عامل روزانه" : "عامل مبدأ"}
                    value={form.sourceIds[0] ?? ""}
                    onChange={(event) => setForm({ ...form, sourceIds: event.target.value ? [event.target.value] : [] })}
                  >
                    <option value="">انتخاب کنید</option>
                    {otherFactors.map((factor) => <option key={factor.id} value={factor.id}>{factor.name}</option>)}
                  </Select>
                ) : TWO_OPS.has(form.operation) ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {[0, 1].map((index) => (
                      <Select
                        key={index}
                        label={index === 0 ? "عامل اول" : "عامل دوم"}
                        value={form.sourceIds[index] ?? ""}
                        onChange={(event) => {
                          const sourceIds = [form.sourceIds[0] ?? "", form.sourceIds[1] ?? ""];
                          sourceIds[index] = event.target.value;
                          setForm({ ...form, sourceIds });
                        }}
                      >
                        <option value="">انتخاب کنید</option>
                        {otherFactors.map((factor) => <option key={factor.id} value={factor.id}>{factor.name}</option>)}
                      </Select>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {otherFactors.map((factor) => (
                      <label key={factor.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={form.sourceIds.includes(factor.id)}
                          onChange={(event) => {
                            const sourceIds = event.target.checked
                              ? [...form.sourceIds, factor.id]
                              : form.sourceIds.filter((id) => id !== factor.id);
                            setForm({ ...form, sourceIds });
                          }}
                        />
                        {factor.name}
                      </label>
                    ))}
                    {otherFactors.length === 0 && <p className="text-sm text-muted">عامل مناسبی برای این عملگر وجود ندارد.</p>}
                  </div>
                )}
              </>
            )}
            {isAdmin && !form.id && (
              <div>
                <p className="mb-1 text-sm font-bold text-navy">کلاس‌ها</p>
                <p className="mb-2 text-xs leading-6 text-muted">
                  همین تعریف برای درس «{courseName}» در کلاس‌های انتخاب‌شده ذخیره می‌شود. اگر نام عامل «نمره ی ماهانه» باشد، عامل مدیر همان کلاس‌ها به‌روز می‌شود.
                </p>
                <div className="max-h-40 space-y-2 overflow-auto rounded-md border border-line p-2">
                  {sameCourseClasses.map((item) => (
                    <label key={item.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={form.classIds.includes(item.id)}
                        disabled={item.id === classId}
                        onChange={(event) => {
                          const classIds = event.target.checked
                            ? [...form.classIds, item.id]
                            : form.classIds.filter((id) => id !== item.id);
                          setForm({ ...form, classIds });
                        }}
                      />
                      {item.name}
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={closeForm}>انصراف</Button>
              <Button onClick={saveFactor} disabled={busy}>ذخیره</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
