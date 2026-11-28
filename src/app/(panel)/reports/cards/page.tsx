"use client";

import { useEffect, useMemo, useState } from "react";
import { api, downloadFile, getStoredUser } from "@/lib/api";
import { Alert, Button, Loading, PageHeader, Select, useBusy } from "@/components/ui";
import { fullName, toPersianDigits, todayJalali } from "@/lib/format";

const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];

type ManagerChoice = { id: string; name: string; overall: boolean; onReportCard: boolean };
type TeacherChoice = { name: string; onReportCard: boolean; courses: number };
type Catalog = { managers: ManagerChoice[]; teachers: TeacherChoice[] };
type StudentOption = { id: string; firstName: string; lastName: string; className: string };
type CourseOption = { classId: string; className: string; courseName: string };
type ExportPeriod = "DAILY" | "OCCASIONAL" | "MONTHLY";
const PERIOD_LABEL: Record<ExportPeriod, string> = { DAILY: "روزانه", OCCASIONAL: "موردی", MONTHLY: "ماهانه" };

export default function ReportCardsPage() {
  const today = todayJalali();
  const [todayYear, todayMonth] = today.split("/");
  const years = useMemo(() => {
    const current = Number(todayYear);
    return [current - 1, current, current + 1].map(String);
  }, [todayYear]);
  const [year, setYear] = useState(todayYear);
  const [monthNumber, setMonthNumber] = useState(todayMonth);
  const [classId, setClassId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [classes, setClasses] = useState<Array<{ id: string; name: string }>>([]);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [managerIds, setManagerIds] = useState<string[]>([]);
  const [teacherNames, setTeacherNames] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [role, setRole] = useState<"ADMIN" | "TEACHER" | null>(null);
  const [tab, setTab] = useState<"card" | "export">("card");
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [exportClassId, setExportClassId] = useState("");
  const [exportCourse, setExportCourse] = useState("");
  const [exportYear, setExportYear] = useState(todayYear);
  const [exportMonthNumber, setExportMonthNumber] = useState(todayMonth);
  const [exportPeriod, setExportPeriod] = useState<ExportPeriod>("MONTHLY");
  const [exportMessage, setExportMessage] = useState("");
  const { error, success, setError, busy, run, loading, loadData } = useBusy(true);
  const month = `${year}/${monthNumber}`;
  const exportMonth = `${exportYear}/${exportMonthNumber}`;
  const exportClasses = useMemo(() => {
    const map = new Map<string, string>();
    for (const course of courses) map.set(course.classId, course.className);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "fa"));
  }, [courses]);
  const exportCourses = courses.filter((course) => course.classId === exportClassId);

  useEffect(() => {
    const stored = getStoredUser()?.role === "TEACHER" ? "TEACHER" : "ADMIN";
    setRole(stored);
    if (stored === "TEACHER") setTab("export");
    api<CourseOption[]>("/grade-factors/courses").then((rows) => {
      setCourses(rows);
      const first = rows[0];
      if (!first) return;
      setExportClassId(first.classId);
      setExportCourse(first.courseName);
    }).catch(() => undefined);
    if (stored !== "ADMIN") return;
    api<Array<{ id: string; name: string }>>("/classes").then(setClasses).catch(() => undefined);
    loadData(() => api<Catalog>("/reports/cards/factors")).then((data) => {
      if (!data) return;
      setCatalog(data);
      setManagerIds(data.managers.filter((factor) => factor.onReportCard).map((factor) => factor.id));
      setTeacherNames(data.teachers.filter((factor) => factor.onReportCard).map((factor) => factor.name));
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (role !== "ADMIN") return;
    api<StudentOption[]>(`/reports/cards/students?month=${encodeURIComponent(month)}${classId ? `&classId=${classId}` : ""}`)
      .then((rows) => {
        setStudents(rows);
        setStudentId((current) => rows.some((student) => student.id === current) ? current : "");
      })
      .catch(() => setStudents([]));
  }, [month, classId, role]);

  function toggle(list: string[], value: string, checked: boolean) {
    return checked ? [...list, value] : list.filter((item) => item !== value);
  }

  async function saveFactors() {
    setMessage("");
    try {
      const data = await run(() => api<Catalog>("/reports/cards/factors", {
        method: "PUT",
        body: JSON.stringify({ managerFactorIds: managerIds, teacherNames }),
      }), "عامل‌های کارنامه ثبت شد");
      if (!data) return;
      setCatalog(data);
      setManagerIds(data.managers.filter((factor) => factor.onReportCard).map((factor) => factor.id));
      setTeacherNames(data.teachers.filter((factor) => factor.onReportCard).map((factor) => factor.name));
    } catch (caught) {
      setError("");
      setMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  async function downloadExport(kind: "excel" | "pdf") {
    if (!exportClassId || !exportCourse) {
      setExportMessage("کلاس و درس را انتخاب کنید");
      return;
    }
    setExportMessage("");
    const query = new URLSearchParams({
      classId: exportClassId,
      courseName: exportCourse,
      month: exportMonth,
      period: exportPeriod,
    });
    try {
      await downloadFile(`/grade-factors/${kind}?${query.toString()}`, `grade-factors-${exportPeriod.toLowerCase()}.${kind === "excel" ? "xlsx" : "pdf"}`);
    } catch (caught) {
      setExportMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  async function download() {
    setMessage("");
    const query = new URLSearchParams({ month });
    if (classId) query.set("classId", classId);
    if (studentId) query.set("studentId", studentId);
    try {
      await downloadFile(`/reports/cards/pdf?${query.toString()}`, "report-cards.pdf");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  return (
    <div>
      <PageHeader
        title={tab === "export" ? "خروجی نمره‌ها" : "کارنامه"}
        subtitle={tab === "export"
          ? "خروجی روزانه، موردی و ماهانه برای یک کلاس و درس. دبیر فقط درس‌های خودش را می‌بیند و مدیر همه را."
          : "عامل ماهانه ستون کارنامه است و نام درس ردیف آن. نمره کلی، که به کلاس و درس وصل نیست، ردیف جداگانه می‌شود."}
      />
      <Alert message={error || message || exportMessage} />
      {success && <Alert message={success} type="success" />}
      {role === "ADMIN" && (
        <div className="mb-4 flex flex-wrap gap-2">
          <Button variant={tab === "card" ? "primary" : "outline"} onClick={() => setTab("card")}>کارنامه</Button>
          <Button variant={tab === "export" ? "primary" : "outline"} onClick={() => setTab("export")}>خروجی نمره‌ها</Button>
        </div>
      )}
      {tab === "export" ? (
        <section className="official-card grid gap-3 rounded-md p-4 md:grid-cols-3">
          <Select label="دوره" value={exportPeriod} onChange={(event) => setExportPeriod(event.target.value as ExportPeriod)}>
            <option value="DAILY">روزانه</option>
            <option value="OCCASIONAL">موردی</option>
            <option value="MONTHLY">ماهانه</option>
          </Select>
          <Select label="کلاس" value={exportClassId} onChange={(event) => {
            const next = event.target.value;
            setExportClassId(next);
            const first = courses.find((course) => course.classId === next);
            setExportCourse(first?.courseName ?? "");
          }}>
            {exportClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
          <Select label="درس" value={exportCourse} onChange={(event) => setExportCourse(event.target.value)}>
            {exportCourses.map((course) => <option key={course.courseName} value={course.courseName}>{course.courseName}</option>)}
          </Select>
          <Select label="سال" value={exportYear} onChange={(event) => setExportYear(event.target.value)}>
            {years.map((item) => <option key={item} value={item}>{toPersianDigits(item)}</option>)}
          </Select>
          <Select label="ماه" value={exportMonthNumber} onChange={(event) => setExportMonthNumber(event.target.value)}>
            {MONTHS.map((label, index) => {
              const value = String(index + 1).padStart(2, "0");
              return <option key={value} value={value}>{label}</option>;
            })}
          </Select>
          <div className="flex items-end gap-2">
            <Button variant="outline" onClick={() => downloadExport("excel")} disabled={!exportCourse}>اکسل {PERIOD_LABEL[exportPeriod]}</Button>
            <Button onClick={() => downloadExport("pdf")} disabled={!exportCourse}>PDF {PERIOD_LABEL[exportPeriod]}</Button>
          </div>
          {!courses.length && <p className="text-sm text-muted md:col-span-3">درسی برای خروجی پیدا نشد.</p>}
        </section>
      ) : loading && !catalog ? <Loading /> : (
        <div className="space-y-4">
          <section className="official-card rounded-md p-4">
            <h2 className="mb-3 text-sm font-bold text-navy">عامل‌های کارنامه</h2>
            <div className="grid gap-2 md:grid-cols-2">
              {(catalog?.managers ?? []).map((factor) => (
                <label key={factor.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={managerIds.includes(factor.id)}
                    onChange={(event) => setManagerIds(toggle(managerIds, factor.id, event.target.checked))}
                  />
                  <span>{factor.name}</span>
                  <span className="text-xs text-muted">{factor.overall ? "ردیف" : "ستون"}</span>
                </label>
              ))}
              {(catalog?.teachers ?? []).map((factor) => (
                <label key={factor.name} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={teacherNames.includes(factor.name)}
                    onChange={(event) => setTeacherNames(toggle(teacherNames, factor.name, event.target.checked))}
                  />
                  <span>{factor.name}</span>
                  <span className="text-xs text-muted">ستون · دبیر · {toPersianDigits(String(factor.courses))} درس</span>
                </label>
              ))}
            </div>
            {!catalog?.managers.length && !catalog?.teachers.length && <p className="text-sm text-muted">عامل ماهانه‌ای برای کارنامه نیست.</p>}
            <div className="mt-3 flex justify-end">
              <Button onClick={saveFactors} disabled={busy}>ثبت عامل‌ها</Button>
            </div>
          </section>
          <section className="official-card grid gap-3 rounded-md p-4 md:grid-cols-4">
            <Select label="سال" value={year} onChange={(event) => setYear(event.target.value)}>
              {years.map((item) => <option key={item} value={item}>{toPersianDigits(item)}</option>)}
            </Select>
            <Select label="ماه" value={monthNumber} onChange={(event) => setMonthNumber(event.target.value)}>
              {MONTHS.map((label, index) => {
                const value = String(index + 1).padStart(2, "0");
                return <option key={value} value={value}>{label}</option>;
              })}
            </Select>
            <Select label="کلاس" value={classId} onChange={(event) => setClassId(event.target.value)}>
              <option value="">همه کلاس‌ها</option>
              {classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
            <Select label="دانش‌آموز" value={studentId} onChange={(event) => setStudentId(event.target.value)}>
              <option value="">{classId ? "همه دانش‌آموزان کلاس" : "همه دانش‌آموزان"}</option>
              {students.map((student) => (
                <option key={student.id} value={student.id}>{fullName(student)}{classId ? "" : ` — ${student.className}`}</option>
              ))}
            </Select>
            <div className="flex items-end md:col-span-4">
              <Button onClick={download} disabled={busy}>دریافت PDF</Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
