"use client";

import { useEffect, useMemo, useState } from "react";
import { api, downloadFile } from "@/lib/api";
import { Alert, Button, Input, Loading, Modal, PageHeader, Select, Textarea, useBusy } from "@/components/ui";
import { Pager, usePagedItems } from "@/components/pager";
import { includesQuery } from "@/lib/search";
import { compareByLastName, fullName, todayJalali } from "@/lib/format";

type Course = { classId: string; className: string; courseName: string };
type Factor = {
  id: string;
  name: string;
  description?: string | null;
  period: "DAILY" | "MONTHLY";
  kind: "INPUT" | "CALCULATED";
  minGrade: number;
  maxGrade: number;
  operation?: string | null;
  scaleToMax?: number | null;
  definedBy: "ADMIN" | "TEACHER";
  isDefault: boolean;
  editable: boolean;
  sources: Array<{ sourceId: string; position: number; name: string }>;
};
type GradeCell = { value: number | null; count: number; calculated: boolean; editable: boolean };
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
type FactorForm = {
  id?: string;
  name: string;
  description: string;
  period: "DAILY" | "MONTHLY";
  kind: "INPUT" | "CALCULATED";
  minGrade: string;
  maxGrade: string;
  operation: string;
  scaleToMax: string;
  sourceIds: string[];
  isDefault: boolean;
};

const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const PERIOD_LABEL = { DAILY: "روزانه", MONTHLY: "ماهانه" };
const KIND_LABEL = { INPUT: "ورودی", CALCULATED: "محاسباتی" };
const OP_LABEL: Record<string, string> = {
  SUM: "جمع",
  SUBTRACT: "تفریق",
  MULTIPLY: "ضرب",
  DIVIDE: "تقسیم",
  AVERAGE: "میانگین",
  SCALE: "تبدیل سقف",
};
const TWO_OPS = new Set(["SUBTRACT", "MULTIPLY", "DIVIDE"]);

const emptyForm = (): FactorForm => ({
  name: "",
  description: "",
  period: "DAILY",
  kind: "INPUT",
  minGrade: "0",
  maxGrade: "20",
  operation: "AVERAGE",
  scaleToMax: "20",
  sourceIds: [],
  isDefault: false,
});

export default function GradesPage() {
  const today = todayJalali();
  const [year, monthNumber] = today.split("/");
  const [courses, setCourses] = useState<Course[]>([]);
  const [classId, setClassId] = useState("");
  const [courseName, setCourseName] = useState("");
  const [yearValue, setYearValue] = useState(year);
  const [monthValue, setMonthValue] = useState(monthNumber);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [form, setForm] = useState<FactorForm | null>(null);
  const [note, setNote] = useState("");
  const { error, success, loading, busy, loadData, run } = useBusy(false);

  const month = `${yearValue}/${monthValue}`;
  const classes = useMemo(() => {
    const map = new Map<string, string>();
    for (const course of courses) map.set(course.classId, course.className);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "fa"));
  }, [courses]);
  const classCourses = courses.filter((course) => course.classId === classId);
  const years = useMemo(() => {
    const current = Number(year);
    return [current - 1, current, current + 1].map(String);
  }, [year]);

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
    if (!classId || !courseName) {
      setSheet(null);
      return;
    }
    loadData(async () => {
      const data = await api<Sheet>(`/grade-factors/sheet?classId=${classId}&courseName=${encodeURIComponent(courseName)}&month=${month}`);
      setSheet(data);
      const next: Record<string, string> = {};
      for (const student of data.students) {
        for (const factor of data.factors) {
          const cell = student.grades[factor.id];
          if (cell?.editable) next[`${factor.id}:${student.id}`] = cell.value == null ? "" : String(cell.value);
        }
      }
      setDrafts(next);
      setNote("");
    }).catch(() => undefined);
  }, [classId, courseName, month]);

  const students = useMemo(() => {
    const rows = [...(sheet?.students ?? [])].sort(compareByLastName);
    return rows.filter((row) => includesQuery(query, row.firstName, row.lastName, row.nationalCode));
  }, [sheet, query]);
  const paged = usePagedItems(students, `${classId}:${courseName}:${month}:${query}`);

  function openCreate() {
    setForm(emptyForm());
  }

  function openEdit(factor: Factor) {
    setForm({
      id: factor.id,
      name: factor.name,
      description: factor.description ?? "",
      period: factor.period,
      kind: factor.kind,
      minGrade: String(factor.minGrade),
      maxGrade: String(factor.maxGrade),
      operation: factor.operation ?? "AVERAGE",
      scaleToMax: factor.scaleToMax == null ? "20" : String(factor.scaleToMax),
      sourceIds: [...factor.sources].sort((a, b) => a.position - b.position).map((source) => source.sourceId),
      isDefault: factor.isDefault,
    });
  }

  async function reload() {
    if (!classId || !courseName) return;
    const data = await api<Sheet>(`/grade-factors/sheet?classId=${classId}&courseName=${encodeURIComponent(courseName)}&month=${month}`);
    setSheet(data);
  }

  async function saveFactor() {
    if (!form || !classId || !courseName) return;
    const sources = form.kind === "CALCULATED"
      ? form.sourceIds.filter(Boolean).map((sourceId, position) => ({ sourceId, position }))
      : [];
    const body = {
      classId,
      courseName,
      name: form.name,
      description: form.description,
      period: form.isDefault ? "MONTHLY" : form.period,
      kind: form.kind,
      minGrade: Number(form.minGrade),
      maxGrade: Number(form.maxGrade),
      operation: form.kind === "CALCULATED" ? form.operation : undefined,
      scaleToMax: form.kind === "CALCULATED" && form.operation === "SCALE" ? Number(form.scaleToMax) : undefined,
      sources,
    };
    await run(async () => {
      if (form.id) await api(`/grade-factors/${form.id}`, { method: "PATCH", body: JSON.stringify(body) });
      else await api("/grade-factors", { method: "POST", body: JSON.stringify(body) });
      setForm(null);
      await reload();
    }, "عامل ذخیره شد");
  }

  async function removeFactor(factor: Factor) {
    await run(async () => {
      await api(`/grade-factors/${factor.id}`, { method: "DELETE" });
      await reload();
    }, "عامل حذف شد");
  }

  async function saveGrades() {
    if (!sheet) return;
    const inputs = sheet.factors.filter((factor) => factor.period === "MONTHLY" && factor.kind === "INPUT");
    await run(async () => {
      for (const factor of inputs) {
        await api("/grade-factors/entries", {
          method: "PUT",
          body: JSON.stringify({
            factorId: factor.id,
            periodKey: month,
            entries: sheet.students.map((student) => {
              const raw = drafts[`${factor.id}:${student.id}`] ?? "";
              return { studentId: student.id, value: raw.trim() === "" ? null : Number(raw) };
            }),
          }),
        });
      }
      await reload();
    }, "نمره‌های ورودی ذخیره شد");
  }

  async function calculate() {
    if (!classId || !courseName) return;
    await run(async () => {
      const result = await api<{ written: number; skipped: Array<{ student: string; factor: string; reason: string }> }>("/grade-factors/calculate", {
        method: "POST",
        body: JSON.stringify({ classId, courseName, month }),
      });
      await reload();
      const skipped = result.skipped.slice(0, 8).map((item) => `${item.student} / ${item.factor}: ${item.reason}`);
      setNote(skipped.length ? `${result.written} نمره محاسبه شد. موارد بدون داده:\n${skipped.join("\n")}` : `${result.written} نمره محاسبه شد.`);
    });
  }

  const otherFactors = (sheet?.factors ?? []).filter((factor) => factor.id !== form?.id);

  return (
    <div>
      <PageHeader
        title="عوامل نمره"
        subtitle="برای هر درس عامل روزانه یا ماهانه تعریف کنید. نمره ماهانه پیش‌فرض را فقط مدیر می‌تواند به فرمول تبدیل کند."
        actions={<Button onClick={openCreate} disabled={!classId || !courseName}>عامل جدید</Button>}
      />
      <Alert message={error} />
      {success && <Alert message={success} type="success" />}
      {note && <Alert message={note} type="success" className="whitespace-pre-line" />}
      {loading && !sheet ? <Loading /> : null}
      <div className="official-card mb-4 grid gap-3 rounded-md p-4 md:grid-cols-4">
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
          {years.map((item) => <option key={item} value={item}>{item}</option>)}
        </Select>
        <Select label="ماه" value={monthValue} onChange={(event) => setMonthValue(event.target.value)}>
          {MONTHS.map((label, index) => {
            const value = String(index + 1).padStart(2, "0");
            return <option key={value} value={value}>{label}</option>;
          })}
        </Select>
      </div>
      {!courses.length && !loading && <p className="text-sm text-muted">درسی برای ثبت نمره پیدا نشد.</p>}
      {sheet && (
        <>
          <div className="mb-4 grid gap-3 md:grid-cols-2">
            {sheet.factors.map((factor) => (
              <div key={factor.id} className="official-card rounded-md p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-bold text-navy">{factor.name}</div>
                    <div className="mt-1 text-xs text-muted">
                      {PERIOD_LABEL[factor.period]} · {KIND_LABEL[factor.kind]} · {factor.minGrade} تا {factor.maxGrade}
                      {factor.definedBy === "ADMIN" ? " · مدیر" : " · دبیر"}
                    </div>
                  </div>
                  {factor.editable && (
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => openEdit(factor)}>ویرایش</Button>
                      {!factor.isDefault && <Button variant="outline" onClick={() => removeFactor(factor)}>حذف</Button>}
                    </div>
                  )}
                </div>
                {factor.description && <p className="mt-2 text-sm">{factor.description}</p>}
                {factor.kind === "CALCULATED" && (
                  <p className="mt-2 text-sm">
                    {OP_LABEL[factor.operation ?? ""] ?? factor.operation}
                    {factor.operation === "SCALE" ? ` تا ${factor.scaleToMax}` : ""}: {factor.sources.map((source) => source.name).join("، ") || "بدون عامل"}
                  </p>
                )}
              </div>
            ))}
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="max-w-sm flex-1">
              <Input placeholder="جستجو در دانش‌آموزان" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="جستجو در دانش‌آموزان" />
            </div>
            <Button onClick={saveGrades} disabled={busy}>ذخیره نمره‌ها</Button>
            <Button variant="outline" onClick={calculate} disabled={busy}>محاسبه</Button>
            <Button variant="outline" onClick={() => downloadFile(`/grade-factors/excel?classId=${classId}&courseName=${encodeURIComponent(courseName)}&month=${month}`, "grade-factors.xlsx")}>اکسل</Button>
            <Button variant="outline" onClick={() => downloadFile(`/grade-factors/pdf?classId=${classId}&courseName=${encodeURIComponent(courseName)}&month=${month}`, "grade-factors.pdf")}>PDF</Button>
          </div>
          <div className="official-card table-wrap rounded-md">
            <table className="data">
              <thead>
                <tr>
                  <th>دانش‌آموز</th>
                  {sheet.factors.map((factor) => <th key={factor.id}>{factor.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {paged.items.map((student) => (
                  <tr key={student.id}>
                    <td>{fullName(student)}</td>
                    {sheet.factors.map((factor) => {
                      const cell = student.grades[factor.id];
                      if (cell?.editable) {
                        return (
                          <td key={factor.id}>
                            <input
                              type="number"
                              min={factor.minGrade}
                              max={factor.maxGrade}
                              step="0.01"
                              className="w-24 rounded-md border border-line bg-white px-2 py-1 text-sm"
                              value={drafts[`${factor.id}:${student.id}`] ?? ""}
                              onChange={(event) => setDrafts({ ...drafts, [`${factor.id}:${student.id}`]: event.target.value })}
                            />
                          </td>
                        );
                      }
                      const text = cell?.value == null ? "-" : factor.period === "DAILY" ? `${cell.value} (${cell.count})` : String(cell.value);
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
      <Modal open={!!form} title={form?.id ? "ویرایش عامل" : "عامل جدید"} onClose={() => setForm(null)}>
        {form && (
          <div className="space-y-3">
            <Input label="نام" value={form.name} disabled={form.isDefault} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            <Textarea label="توضیح" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            <div className="grid gap-3 md:grid-cols-2">
              <Select label="دوره" value={form.period} disabled={form.isDefault} onChange={(event) => setForm({ ...form, period: event.target.value as FactorForm["period"] })}>
                <option value="DAILY">روزانه</option>
                <option value="MONTHLY">ماهانه</option>
              </Select>
              <Select label="نوع" value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as FactorForm["kind"] })}>
                <option value="INPUT">ورودی</option>
                <option value="CALCULATED">محاسباتی</option>
              </Select>
              <Input label="کمینه" type="number" value={form.minGrade} onChange={(event) => setForm({ ...form, minGrade: event.target.value })} />
              <Input label="بیشینه" type="number" value={form.maxGrade} onChange={(event) => setForm({ ...form, maxGrade: event.target.value })} />
            </div>
            {form.kind === "CALCULATED" && (
              <>
                <Select label="عملگر" value={form.operation} onChange={(event) => setForm({ ...form, operation: event.target.value, sourceIds: [] })}>
                  {Object.entries(OP_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </Select>
                {form.operation === "SCALE" && (
                  <Input label="سقف جدید" type="number" value={form.scaleToMax} onChange={(event) => setForm({ ...form, scaleToMax: event.target.value })} />
                )}
                {form.operation === "SCALE" ? (
                  <Select
                    label="عامل مبدأ"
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
                        {factor.name} ({PERIOD_LABEL[factor.period]})
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setForm(null)}>انصراف</Button>
              <Button onClick={saveFactor} disabled={busy}>ذخیره</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
