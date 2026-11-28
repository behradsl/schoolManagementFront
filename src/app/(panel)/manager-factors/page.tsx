"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { Alert, Button, Input, Loading, Modal, PageHeader, Select, Textarea, useBusy } from "@/components/ui";
import { JalaliDatePicker } from "@/components/jalali-date-picker";
import { Pager, usePagedItems } from "@/components/pager";
import { compareByLastName, fullName, toPersianDigits, todayJalali } from "@/lib/format";
import { includesQuery } from "@/lib/search";

function DateListEditor({ dates, onChange }: { dates: string[]; onChange: (dates: string[]) => void }) {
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
          <JalaliDatePicker label="تاریخ این کلاس و درس" value={value} onChange={setValue} />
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
import { boundValue, boundsMessage, rangeLabel, rangeWarning } from "@/lib/grade-formula";

const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];

type Period = "DAILY" | "MONTHLY" | "OCCASIONAL";
type Kind = "INPUT" | "CALCULATED";
type ScopeKind = "ALL" | "COURSE" | "CLASS" | "PAIR" | "OVERALL";
type Source = { sourceId: string; position: number; name: string };
type ManagerOverride = {
  id: string;
  classId: string | null;
  courseName: string | null;
  className: string | null;
  scope: string;
  kind: Kind;
  operation: string | null;
  scaleToMax: number | null;
  sources: Source[];
};
type ManagerFactor = {
  id: string;
  name: string;
  description: string | null;
  period: Period;
  kind: Kind;
  eventDates: string[];
  minGrade: number | null;
  maxGrade: number | null;
  operation: string | null;
  scaleToMax: number | null;
  isDefault: boolean;
  overall: boolean;
  classId: string | null;
  courseName: string | null;
  className: string | null;
  scope: string;
  sources: Source[];
  overrides: ManagerOverride[];
};
type Catalog = { factors: ManagerFactor[]; classes: Array<{ id: string; name: string }>; courses: string[] };
type OverallStudent = { id: string; firstName: string; lastName: string; nationalCode: string; value: number | null };
type OverallSheet = { className: string; month: string; minGrade: number | null; maxGrade: number | null; students: OverallStudent[] };
type GradeEditor = {
  factor: ManagerFactor;
  classId: string;
  year: string;
  monthNumber: string;
  query: string;
  values: Record<string, string>;
  sheet: OverallSheet | null;
  message: string;
};
type FactorForm = {
  id?: string;
  name: string;
  description: string;
  period: Period;
  kind: Kind;
  eventDates: string[];
  minGrade: string;
  maxGrade: string;
  operation: string;
  scaleToMax: string;
  sourceIds: string[];
  scope: ScopeKind;
  classId: string;
  courseName: string;
  isDefault: boolean;
};
type OverrideForm = {
  factorId: string;
  classId: string;
  courseName: string;
  kind: Kind;
  operation: string;
  scaleToMax: string;
  sourceIds: string[];
};

const KIND_LABEL = { INPUT: "ورودی", CALCULATED: "محاسباتی" };
const PERIOD_LABEL = { DAILY: "روزانه", MONTHLY: "ماهانه", OCCASIONAL: "موردی" };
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
  SUM_OVERALL: "جمع نمره هر کلاس و درس",
  AVERAGE_OVERALL: "میانگین نمره هر کلاس و درس",
};
const BATCH_OPS = new Set(["SUM_DAILY", "AVERAGE_DAILY", "SUM_OCCASIONAL", "AVERAGE_OCCASIONAL"]);
const TWO_OPS = new Set(["SUBTRACT", "MULTIPLY", "DIVIDE"]);

function storedOperation(operation: string) {
  return operation.replace(/_(DAILY|OCCASIONAL|OVERALL)$/, "");
}

function scopeOf(scope: ScopeKind, classId: string, courseName: string) {
  if (scope === "OVERALL") return { classId: null, courseName: null, overall: true };
  if (scope === "COURSE") return { classId: null, courseName, overall: false };
  if (scope === "CLASS") return { classId, courseName: null, overall: false };
  if (scope === "PAIR") return { classId, courseName, overall: false };
  return { classId: null, courseName: null, overall: false };
}

function scopeKind(factor: { overall?: boolean; classId: string | null; courseName: string | null }): ScopeKind {
  if (factor.overall) return "OVERALL";
  if (factor.classId && factor.courseName) return "PAIR";
  if (factor.classId) return "CLASS";
  if (factor.courseName) return "COURSE";
  return "ALL";
}

function covers(factor: { classId: string | null; courseName: string | null }, scope: { classId: string | null; courseName: string | null }) {
  if (factor.classId && factor.classId !== scope.classId) return false;
  if (factor.courseName && factor.courseName !== scope.courseName) return false;
  if (!scope.classId && factor.classId) return false;
  if (!scope.courseName && factor.courseName) return false;
  return true;
}

function operatorChoices(period: Period) {
  const choices = ["SUM", "SUBTRACT", "MULTIPLY", "DIVIDE", "AVERAGE", "SCALE"];
  if (period === "MONTHLY") choices.push("SUM_DAILY", "AVERAGE_DAILY", "SUM_OCCASIONAL", "AVERAGE_OCCASIONAL");
  return choices;
}

function sourcePeriod(period: Period, operation: string): Period {
  if (operation.endsWith("_DAILY")) return "DAILY";
  if (operation.endsWith("_OCCASIONAL")) return "OCCASIONAL";
  return period;
}

function uiOperation(factor: ManagerFactor, factors: ManagerFactor[]) {
  const operation = factor.operation ?? "";
  if (factor.overall && (operation === "SUM" || operation === "AVERAGE")) return `${operation}_OVERALL`;
  if (factor.period !== "MONTHLY" || (operation !== "SUM" && operation !== "AVERAGE") || !factor.sources.length) return operation || "AVERAGE";
  const periods = factor.sources.map((source) => factors.find((item) => item.id === source.sourceId)?.period);
  if (periods.every((item) => item === "DAILY")) return `${operation}_DAILY`;
  if (periods.every((item) => item === "OCCASIONAL")) return `${operation}_OCCASIONAL`;
  return operation;
}

const emptyFactor = (): FactorForm => ({
  name: "",
  description: "",
  period: "MONTHLY",
  kind: "INPUT",
  eventDates: [],
  minGrade: "0",
  maxGrade: "20",
  operation: "AVERAGE",
  scaleToMax: "20",
  sourceIds: [],
  scope: "ALL",
  classId: "",
  courseName: "",
  isDefault: false,
});

export default function ManagerFactorsPage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [form, setForm] = useState<FactorForm | null>(null);
  const [exception, setException] = useState<OverrideForm | null>(null);
  const [formMessage, setFormMessage] = useState("");
  const [exceptionMessage, setExceptionMessage] = useState("");
  const [gradeEditor, setGradeEditor] = useState<GradeEditor | null>(null);
  const today = todayJalali();
  const [todayYear, todayMonth] = today.split("/");
  const years = useMemo(() => {
    const current = Number(todayYear);
    return [current - 1, current, current + 1].map(String);
  }, [todayYear]);
  const gradeRows = useMemo(() => {
    const students = gradeEditor?.sheet?.students ?? [];
    return [...students]
      .sort(compareByLastName)
      .filter((student) => includesQuery(gradeEditor?.query ?? "", student.firstName, student.lastName, student.nationalCode));
  }, [gradeEditor]);
  const pagedGrades = usePagedItems(gradeRows, `${gradeEditor?.factor.id ?? ""}:${gradeEditor?.classId ?? ""}:${gradeEditor?.year ?? ""}:${gradeEditor?.monthNumber ?? ""}:${gradeEditor?.query ?? ""}`);
  const { error, success, loading, busy, loadData, run, setSuccess, setError } = useBusy(true);

  async function load() {
    const data = await loadData(() => api<Catalog>("/manager-factors"));
    if (data) setCatalog(data);
  }

  useEffect(() => { load().catch(() => undefined); }, []);

  useEffect(() => {
    if (!gradeEditor) return;
    const { factor, classId, year, monthNumber } = gradeEditor;
    if (!classId) return;
    const month = `${year}/${monthNumber}`;
    let cancelled = false;
    api<OverallSheet>(`/manager-factors/${factor.id}/grades?classId=${classId}&month=${encodeURIComponent(month)}`)
      .then((sheet) => {
        if (cancelled || !sheet) return;
        const values: Record<string, string> = {};
        for (const student of sheet.students) values[student.id] = student.value == null ? "" : String(student.value);
        setGradeEditor((current) => {
          if (!current || current.factor.id !== factor.id || current.classId !== classId || current.year !== year || current.monthNumber !== monthNumber) return current;
          return { ...current, sheet, values, message: "" };
        });
      })
      .catch((caught) => {
        if (cancelled) return;
        setGradeEditor((current) => {
          if (!current || current.factor.id !== factor.id || current.classId !== classId || current.year !== year || current.monthNumber !== monthNumber) return current;
          return { ...current, sheet: null, values: {}, message: caught instanceof Error ? caught.message : "خطا" };
        });
      });
    return () => { cancelled = true; };
  }, [gradeEditor?.factor.id, gradeEditor?.classId, gradeEditor?.year, gradeEditor?.monthNumber]);

  function candidates(period: Period, operation: string, scope: { classId: string | null; courseName: string | null; overall?: boolean }, selfId?: string) {
    if (scope.overall) {
      return (catalog?.factors ?? []).filter((factor) => factor.id !== selfId && !factor.overall && factor.period === "MONTHLY");
    }
    return (catalog?.factors ?? []).filter((factor) => factor.id !== selfId && !factor.overall && factor.period === sourcePeriod(period, operation) && covers(factor, scope));
  }

  function closeForm() {
    setForm(null);
    setFormMessage("");
  }

  function closeException() {
    setException(null);
    setExceptionMessage("");
  }

  function openGrades(factor: ManagerFactor) {
    setGradeEditor({
      factor,
      classId: catalog?.classes[0]?.id ?? "",
      year: todayYear,
      monthNumber: todayMonth,
      query: "",
      values: {},
      sheet: null,
      message: "",
    });
  }

  function closeGrades() {
    setGradeEditor(null);
  }

  async function saveGrades() {
    if (!gradeEditor?.sheet) return;
    const entries = gradeEditor.sheet.students.map((student) => {
      const raw = (gradeEditor.values[student.id] ?? "").trim();
      return { studentId: student.id, value: raw === "" ? null : Number(raw) };
    });
    if (entries.some((entry) => entry.value != null && Number.isNaN(entry.value))) {
      setGradeEditor({ ...gradeEditor, message: "نمره باید عدد باشد" });
      return;
    }
    const month = `${gradeEditor.year}/${gradeEditor.monthNumber}`;
    setGradeEditor({ ...gradeEditor, message: "" });
    try {
      await run(() => api<OverallSheet>(`/manager-factors/${gradeEditor.factor.id}/grades`, {
        method: "PUT",
        body: JSON.stringify({ classId: gradeEditor.classId, month, entries }),
      }));
      setGradeEditor(null);
      setSuccess("نمره‌های کلی ذخیره شد");
    } catch (caught) {
      setError("");
      setGradeEditor({ ...gradeEditor, message: caught instanceof Error ? caught.message : "خطا" });
    }
  }

  function openCreate() {
    setFormMessage("");
    setForm({
      ...emptyFactor(),
      classId: catalog?.classes[0]?.id ?? "",
      courseName: catalog?.courses[0] ?? "",
    });
  }

  function openEdit(factor: ManagerFactor) {
    const operation = uiOperation(factor, catalog?.factors ?? []);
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
        .slice(0, BATCH_OPS.has(operation) ? 1 : undefined),
      scope: scopeKind(factor),
      classId: factor.classId ?? catalog?.classes[0]?.id ?? "",
      courseName: factor.courseName ?? catalog?.courses[0] ?? "",
      isDefault: factor.isDefault,
    });
  }

  async function saveFactor() {
    if (!form) return;
    const scope = scopeOf(form.scope, form.classId, form.courseName);
    const overall = form.scope === "OVERALL";
    const calculated = form.kind === "CALCULATED";
    const chosen = overall
      ? (calculated ? form.sourceIds.slice(0, 1).filter(Boolean) : [])
      : calculated
        ? (BATCH_OPS.has(form.operation) ? form.sourceIds.slice(0, 1) : form.sourceIds).filter(Boolean)
        : [];
    const body = {
      name: form.name,
      description: form.description,
      period: overall || form.isDefault ? "MONTHLY" : form.period,
      eventDates: form.period === "OCCASIONAL" && form.scope === "PAIR" ? form.eventDates : [],
      kind: form.kind,
      minGrade: boundValue(form.minGrade),
      maxGrade: boundValue(form.maxGrade),
      operation: !calculated ? undefined : overall ? (form.operation === "SUM" || form.operation === "SUM_OVERALL" ? "SUM" : "AVERAGE") : storedOperation(form.operation),
      scaleToMax: !overall && calculated && form.operation === "SCALE" ? Number(form.scaleToMax) : undefined,
      overall,
      classId: overall ? undefined : scope.classId ?? undefined,
      courseName: overall ? undefined : scope.courseName ?? undefined,
      sources: chosen.map((sourceId, position) => ({ sourceId, position })),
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
    if (overall && calculated && chosen.length === 0) {
      setFormMessage("عامل ماهانه مبدأ را انتخاب کنید");
      return;
    }
    if (form.period === "OCCASIONAL" && form.scope === "PAIR" && form.eventDates.length === 0) {
      setFormMessage("حداقل یک تاریخ برای عامل موردی این کلاس و درس وارد کنید");
      return;
    }
    const editing = Boolean(form.id);
    setFormMessage("");
    try {
      const data = await run(() => api<Catalog>(form.id ? `/manager-factors/${form.id}` : "/manager-factors", {
        method: form.id ? "PATCH" : "POST",
        body: JSON.stringify(body),
      }));
      if (!data) return;
      setCatalog(data);
      setForm(null);
      setSuccess(editing ? "عامل مدیر ویرایش شد" : "عامل مدیر ذخیره شد");
    } catch (caught) {
      setError("");
      setFormMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  async function removeFactor(factor: ManagerFactor) {
    if (!confirm(`حذف عامل «${factor.name}» از همه کلاس‌ها؟`)) return;
    await run(async () => {
      await api(`/manager-factors/${factor.id}`, { method: "DELETE" });
      await load();
    }, "عامل حذف شد");
  }

  function openException(factor: ManagerFactor) {
    setExceptionMessage("");
    setException({
      factorId: factor.id,
      classId: factor.classId ?? catalog?.classes[0]?.id ?? "",
      courseName: factor.courseName ?? catalog?.courses[0] ?? "",
      kind: "CALCULATED",
      operation: "AVERAGE",
      scaleToMax: "20",
      sourceIds: [],
    });
  }

  async function saveException() {
    if (!exception) return;
    const factor = catalog?.factors.find((item) => item.id === exception.factorId);
    if (!factor) return;
    const classId = factor.classId || exception.classId;
    const courseName = factor.courseName || exception.courseName;
    const scope = {
      classId: factor.classId || exception.classId ? classId : null,
      courseName: factor.courseName || exception.courseName ? courseName : null,
    };
    if (!factor.classId && !exception.classId) scope.classId = null;
    if (!factor.courseName && !exception.courseName) scope.courseName = null;
    const chosen = exception.kind === "CALCULATED"
      ? (BATCH_OPS.has(exception.operation) ? exception.sourceIds.slice(0, 1) : exception.sourceIds).filter(Boolean)
      : [];
    setExceptionMessage("");
    try {
      const data = await run(() => api<Catalog>(`/manager-factors/${exception.factorId}/overrides`, {
        method: "POST",
        body: JSON.stringify({
          classId: scope.classId ?? undefined,
          courseName: scope.courseName ?? undefined,
          kind: exception.kind,
          operation: exception.kind === "CALCULATED" ? storedOperation(exception.operation) : undefined,
          scaleToMax: exception.kind === "CALCULATED" && exception.operation === "SCALE" ? Number(exception.scaleToMax) : undefined,
          sources: chosen.map((sourceId, position) => ({ sourceId, position })),
        }),
      }));
      if (!data) return;
      setCatalog(data);
      setException(null);
      setSuccess("محاسبه متفاوت ذخیره شد");
    } catch (caught) {
      setError("");
      setExceptionMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  async function removeException(id: string) {
    const data = await run(() => api<Catalog>(`/manager-factors/overrides/${id}`, { method: "DELETE" }), "استثنا حذف شد");
    if (data) setCatalog(data);
  }

  const groups = [
    { title: "نمره کلی دانش‌آموز", items: (catalog?.factors ?? []).filter((factor) => factor.overall) },
    { title: "عوامل عمومی", items: (catalog?.factors ?? []).filter((factor) => !factor.overall && !factor.classId && !factor.courseName) },
    { title: "ویژه یک درس", items: (catalog?.factors ?? []).filter((factor) => factor.courseName && !factor.classId) },
    { title: "ویژه یک کلاس", items: (catalog?.factors ?? []).filter((factor) => factor.classId && !factor.courseName) },
    { title: "ویژه یک کلاس و درس", items: (catalog?.factors ?? []).filter((factor) => factor.classId && factor.courseName) },
  ].filter((group) => group.items.length);

  const formScope = form ? scopeOf(form.scope, form.classId, form.courseName) : null;
  const formSources = form && formScope ? candidates(form.period, form.operation, formScope, form.id) : [];
  const exceptionFactor = catalog?.factors.find((factor) => factor.id === exception?.factorId);
  const exceptionScope = exception && exceptionFactor
    ? {
      classId: exceptionFactor.classId || exception.classId || null,
      courseName: exceptionFactor.courseName || exception.courseName || null,
    }
    : null;
  const exceptionSources = exception && exceptionFactor && exceptionScope
    ? candidates(exceptionFactor.period, exception.operation, exceptionScope, exceptionFactor.id)
    : [];

  return (
    <div>
      <PageHeader
        title="عوامل مدیر"
        subtitle="عامل عمومی برای همه کلاس‌ها و درس‌ها از دبیر نمره می‌گیرد. نمره کلی برای هر دانش‌آموز است: یا مدیر آن را وارد می‌کند، یا از نمره ماهانه همان عامل در کلاس‌ها و درس‌های او ساخته می‌شود."
        actions={<Button onClick={openCreate}>عامل جدید</Button>}
      />
      <Alert message={error} />
      {success && <Alert message={success} type="success" />}
      {loading && !catalog ? <Loading /> : null}
      <div className="space-y-6">
        {groups.map((group) => (
          <section key={group.title}>
            <h2 className="mb-2 text-sm font-bold text-navy">{group.title}</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {group.items.map((factor) => (
                <article key={factor.id} className="official-card rounded-md p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-navy">{factor.name}</div>
                      <div className="mt-1 text-xs text-muted">
                        {PERIOD_LABEL[factor.period]} · {KIND_LABEL[factor.kind]} · {rangeLabel(factor.minGrade, factor.maxGrade)}
                        {factor.overall ? " · نمره کلی دانش‌آموز" : ""}
                        {factor.period === "OCCASIONAL" ? factor.eventDates.length ? ` · ${factor.eventDates.map(toPersianDigits).join("، ")}` : " · تاریخ‌های هر کلاس و درس در صفحه نمره‌ها" : ""}
                        {factor.className ? ` · ${factor.className}` : ""}
                        {factor.courseName ? ` · ${factor.courseName}` : ""}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {factor.overall && factor.kind === "INPUT" && <Button variant="outline" onClick={() => openGrades(factor)}>ثبت نمره</Button>}
                      <Button variant="outline" onClick={() => openEdit(factor)}>ویرایش</Button>
                      {!factor.isDefault && <Button variant="outline" onClick={() => removeFactor(factor)}>حذف</Button>}
                    </div>
                  </div>
                  {factor.description && <p className="mt-2 text-sm">{factor.description}</p>}
                  {factor.kind === "CALCULATED" && (
                    <p className="mt-2 text-sm">{OP_LABEL[uiOperation(factor, catalog?.factors ?? [])] ?? factor.operation}: {factor.sources.map((source) => source.name).join("، ") || "بدون عامل"}</p>
                  )}
                  {!factor.overall && !(factor.classId && factor.courseName) && (
                    <div className="mt-3 space-y-2">
                      {factor.overrides.map((override) => (
                        <div key={override.id} className="rounded-md bg-paper px-3 py-2 text-sm">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-medium">{[override.className, override.courseName].filter(Boolean).join(" · ") || override.scope}</div>
                              <div className="text-xs text-muted">
                                {KIND_LABEL[override.kind]}
                                {override.kind === "CALCULATED" ? ` · ${OP_LABEL[override.operation ?? ""] ?? override.operation}: ${override.sources.map((source) => source.name).join("، ")}` : ""}
                              </div>
                            </div>
                            <Button variant="ghost" onClick={() => removeException(override.id)}>حذف</Button>
                          </div>
                        </div>
                      ))}
                      <Button variant="outline" onClick={() => openException(factor)}>محاسبه متفاوت</Button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      <Modal open={!!form} title={form?.id ? "ویرایش عامل مدیر" : "عامل مدیر جدید"} message={formMessage} onClose={closeForm}>
        {form && (
          <div className="space-y-3">
            <Input label="نام" value={form.name} disabled={form.isDefault} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            <Textarea label="توضیح" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            <div className="grid gap-3 md:grid-cols-2">
              <Select label="دوره" value={form.period} disabled={form.isDefault || form.scope === "OVERALL"} onChange={(event) => setForm({ ...form, period: event.target.value as Period, sourceIds: [] })}>
                <option value="DAILY">روزانه</option>
                <option value="OCCASIONAL">موردی</option>
                <option value="MONTHLY">ماهانه</option>
              </Select>
              <Select label="نوع" value={form.kind} onChange={(event) => {
                const kind = event.target.value as Kind;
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
              <Input label={form.kind === "CALCULATED" ? "کمینه (اختیاری)" : "کمینه"} type="number" value={form.minGrade} onChange={(event) => setForm({ ...form, minGrade: event.target.value })} />
              <Input label={form.kind === "CALCULATED" ? "بیشینه (اختیاری)" : "بیشینه"} type="number" value={form.maxGrade} onChange={(event) => setForm({ ...form, maxGrade: event.target.value })} />
            </div>
            <Select label="محدوده" value={form.scope} disabled={form.isDefault} onChange={(event) => {
              const scope = event.target.value as ScopeKind;
              setForm({
                ...form,
                scope,
                sourceIds: [],
                ...(scope === "OVERALL" ? { period: "MONTHLY" as Period, operation: form.kind === "CALCULATED" ? "AVERAGE_OVERALL" : form.operation } : {}),
              });
            }}>
              <option value="ALL">همه کلاس‌ها و درس‌ها</option>
              <option value="COURSE">یک درس در همه کلاس‌ها</option>
              <option value="CLASS">همه درس‌های یک کلاس</option>
              <option value="PAIR">یک کلاس و یک درس</option>
              <option value="OVERALL">نمره کلی دانش‌آموز</option>
            </Select>
            {form.scope === "OVERALL" && (
              <p className="text-sm text-muted">
                {form.kind === "INPUT"
                  ? "این نمره به یک کلاس یا درس وصل نیست. مدیر برای هر دانش‌آموز مقدار ماهانه را وارد می‌کند."
                  : "این نمره به یک کلاس یا درس وصل نیست. برای هر دانش‌آموز، نمره ماهانه عامل انتخاب‌شده در همه کلاس‌ها و درس‌های او جمع یا میانگین می‌شود. درسی که نمره ندارد در محاسبه نمی‌آید."}
              </p>
            )}
            {(form.scope === "CLASS" || form.scope === "PAIR") && (
              <Select label="کلاس" value={form.classId} onChange={(event) => setForm({ ...form, classId: event.target.value, sourceIds: [] })}>
                {(catalog?.classes ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            )}
            {(form.scope === "COURSE" || form.scope === "PAIR") && (
              <Select label="درس" value={form.courseName} onChange={(event) => setForm({ ...form, courseName: event.target.value, sourceIds: [] })}>
                {(catalog?.courses ?? []).map((item) => <option key={item} value={item}>{item}</option>)}
              </Select>
            )}
            {form.period === "OCCASIONAL" && form.scope === "PAIR" && (
              <DateListEditor dates={form.eventDates} onChange={(eventDates) => setForm({ ...form, eventDates })} />
            )}
            {form.period === "OCCASIONAL" && form.scope !== "PAIR" && form.scope !== "OVERALL" && (
              <p className="text-sm text-muted">تاریخ‌های عامل موردی برای هر کلاس و درس جدا، در صفحه نمره‌ها ثبت می‌شود.</p>
            )}
            {form.kind === "CALCULATED" && (
              <>
                <p className="text-xs leading-6 text-muted">کمینه و بیشینه برای عامل محاسباتی اختیاری است. اگر وارد شود، نتیجه خارج از بازه با کادر قرمز در فهرست نمره‌ها دیده می‌شود.</p>
                <Select label="عملگر" value={form.operation} onChange={(event) => setForm({ ...form, operation: event.target.value, sourceIds: [] })}>
                  {(form.scope === "OVERALL" ? ["AVERAGE_OVERALL", "SUM_OVERALL"] : operatorChoices(form.period)).map((id) => <option key={id} value={id}>{OP_LABEL[id]}</option>)}
                </Select>
                <p className="text-xs leading-6 text-muted">{form.scope === "OVERALL" ? "عامل مبدأ باید ماهانه باشد و خودش برای کلاس و درس تعریف شده باشد." : "عامل‌های محاسباتی فقط از عواملی انتخاب می‌شوند که در همین محدوده برای همه کلاس‌ها و درس‌های آن وجود دارند."}</p>
                {form.operation === "SCALE" && <Input label="سقف جدید" type="number" value={form.scaleToMax} onChange={(event) => setForm({ ...form, scaleToMax: event.target.value })} />}
                {form.scope === "OVERALL" || form.operation === "SCALE" || BATCH_OPS.has(form.operation) ? (
                  <Select label="عامل" value={form.sourceIds[0] ?? ""} onChange={(event) => setForm({ ...form, sourceIds: event.target.value ? [event.target.value] : [] })}>
                    <option value="">انتخاب کنید</option>
                    {formSources.map((factor) => <option key={factor.id} value={factor.id}>{factor.name}</option>)}
                  </Select>
                ) : TWO_OPS.has(form.operation) ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {[0, 1].map((index) => (
                      <Select key={index} label={index === 0 ? "عامل اول" : "عامل دوم"} value={form.sourceIds[index] ?? ""} onChange={(event) => {
                        const sourceIds = [form.sourceIds[0] ?? "", form.sourceIds[1] ?? ""];
                        sourceIds[index] = event.target.value;
                        setForm({ ...form, sourceIds });
                      }}>
                        <option value="">انتخاب کنید</option>
                        {formSources.map((factor) => <option key={factor.id} value={factor.id}>{factor.name}</option>)}
                      </Select>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {formSources.map((factor) => (
                      <label key={factor.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={form.sourceIds.includes(factor.id)}
                          onChange={(event) => setForm({
                            ...form,
                            sourceIds: event.target.checked ? [...form.sourceIds, factor.id] : form.sourceIds.filter((id) => id !== factor.id),
                          })}
                        />
                        {factor.name}
                      </label>
                    ))}
                    {formSources.length === 0 && <p className="text-sm text-muted">عامل مناسبی در این محدوده نیست.</p>}
                  </div>
                )}
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={closeForm}>انصراف</Button>
              <Button onClick={saveFactor} disabled={busy}>ذخیره</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!exception} title="محاسبه متفاوت" message={exceptionMessage} onClose={closeException}>
        {exception && exceptionFactor && (
          <div className="space-y-3">
            <p className="text-sm text-muted">
              «{exceptionFactor.name}» در این محدوده جدا از تعریف عمومی محاسبه می‌شود. استثنای کلاس و درس بر استثنای کلاس، و آن بر استثنای درس مقدم است.
            </p>
            {!exceptionFactor.classId && (
              <Select label="کلاس" value={exception.classId} onChange={(event) => setException({ ...exception, classId: event.target.value, sourceIds: [] })}>
                {!exceptionFactor.courseName && <option value="">همه کلاس‌ها</option>}
                {(catalog?.classes ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            )}
            {!exceptionFactor.courseName && (
              <Select label="درس" value={exception.courseName} onChange={(event) => setException({ ...exception, courseName: event.target.value, sourceIds: [] })}>
                {!exceptionFactor.classId && <option value="">همه درس‌ها</option>}
                {(catalog?.courses ?? []).map((item) => <option key={item} value={item}>{item}</option>)}
              </Select>
            )}
            <Select label="نوع" value={exception.kind} onChange={(event) => setException({ ...exception, kind: event.target.value as Kind })}>
              <option value="INPUT">ورودی</option>
              <option value="CALCULATED">محاسباتی</option>
            </Select>
            {exception.kind === "CALCULATED" && (
              <>
                <Select label="عملگر" value={exception.operation} onChange={(event) => setException({ ...exception, operation: event.target.value, sourceIds: [] })}>
                  {operatorChoices(exceptionFactor.period).map((id) => <option key={id} value={id}>{OP_LABEL[id]}</option>)}
                </Select>
                {exception.operation === "SCALE" && <Input label="سقف جدید" type="number" value={exception.scaleToMax} onChange={(event) => setException({ ...exception, scaleToMax: event.target.value })} />}
                {exception.operation === "SCALE" || BATCH_OPS.has(exception.operation) ? (
                  <Select label="عامل" value={exception.sourceIds[0] ?? ""} onChange={(event) => setException({ ...exception, sourceIds: event.target.value ? [event.target.value] : [] })}>
                    <option value="">انتخاب کنید</option>
                    {exceptionSources.map((factor) => <option key={factor.id} value={factor.id}>{factor.name}</option>)}
                  </Select>
                ) : (
                  <div className="space-y-2">
                    {exceptionSources.map((factor) => (
                      <label key={factor.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={exception.sourceIds.includes(factor.id)}
                          onChange={(event) => setException({
                            ...exception,
                            sourceIds: event.target.checked ? [...exception.sourceIds, factor.id] : exception.sourceIds.filter((id) => id !== factor.id),
                          })}
                        />
                        {factor.name}
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={closeException}>انصراف</Button>
              <Button onClick={saveException} disabled={busy}>ذخیره</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!gradeEditor} title={gradeEditor ? `نمره ${gradeEditor.factor.name}` : "نمره کلی"} message={gradeEditor?.message} onClose={closeGrades}>
        {gradeEditor && (
          <div className="space-y-3">
            <p className="text-sm text-muted">این نمره برای دانش‌آموز است و به درس این کلاس وابسته نیست. مقدار خارج از بازه ذخیره می‌شود و با کادر قرمز دیده می‌شود.</p>
            <div className="grid gap-3 md:grid-cols-3">
              <Select label="کلاس" value={gradeEditor.classId} onChange={(event) => setGradeEditor({ ...gradeEditor, classId: event.target.value, sheet: null, values: {} })}>
                {(catalog?.classes ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
              <Select label="سال" value={gradeEditor.year} onChange={(event) => setGradeEditor({ ...gradeEditor, year: event.target.value, sheet: null, values: {} })}>
                {years.map((item) => <option key={item} value={item}>{toPersianDigits(item)}</option>)}
              </Select>
              <Select label="ماه" value={gradeEditor.monthNumber} onChange={(event) => setGradeEditor({ ...gradeEditor, monthNumber: event.target.value, sheet: null, values: {} })}>
                {MONTHS.map((label, index) => {
                  const value = String(index + 1).padStart(2, "0");
                  return <option key={value} value={value}>{label}</option>;
                })}
              </Select>
            </div>
            <Input label="جستجوی دانش‌آموز" value={gradeEditor.query} onChange={(event) => setGradeEditor({ ...gradeEditor, query: event.target.value })} />
            {!gradeEditor.sheet ? <Loading /> : gradeEditor.sheet.students.length === 0 ? (
              <p className="text-sm text-muted">در این ماه دانش‌آموزی در این کلاس نیست.</p>
            ) : (
              <div className="space-y-2">
                {pagedGrades.items.map((student) => {
                  const raw = gradeEditor.values[student.id] ?? "";
                  const warning = rangeWarning(
                    { minGrade: gradeEditor.sheet?.minGrade ?? null, maxGrade: gradeEditor.sheet?.maxGrade ?? null },
                    raw.trim() === "" ? null : Number(raw),
                  );
                  return (
                    <div key={student.id} className="grid items-center gap-2 sm:grid-cols-[1fr_8rem]">
                      <div className="text-sm">{fullName(student)}</div>
                      <Input
                        type="number"
                        value={raw}
                        title={warning}
                        className={warning ? "border-2 border-red-600 bg-red-50 text-red-800" : ""}
                        onChange={(event) => setGradeEditor({
                          ...gradeEditor,
                          values: { ...gradeEditor.values, [student.id]: event.target.value },
                        })}
                      />
                    </div>
                  );
                })}
                <Pager page={pagedGrades.page} pageCount={pagedGrades.pageCount} from={pagedGrades.from} to={pagedGrades.to} total={pagedGrades.total} onPage={pagedGrades.setPage} />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={closeGrades}>انصراف</Button>
              <Button onClick={saveGrades} disabled={busy || !gradeEditor.sheet}>ذخیره</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
