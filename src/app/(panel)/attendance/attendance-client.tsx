"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { Alert, Button, Input, Loading, Modal, PageHeader, Select, Textarea, statusButtonClass, useBusy } from "@/components/ui";
import { includesQuery } from "@/lib/search";
import { Pager, usePagedItems } from "@/components/pager";
import { cn } from "@/lib/cn";
import { JUST_LABEL, STATUS_LABEL, compareByLastName, fullName } from "@/lib/format";

type Status = "PRESENT" | "ABSENT" | "DELAY" | "RUSH";
type Row = {
  student: { id: string; firstName: string; lastName: string; nationalCode: string };
  attendance: {
    id: string;
    status: Status;
    justification?: { type: string; note?: string | null } | null;
  } | null;
};
type DailyFactor = { id: string; name: string; description?: string | null; minGrade: number; maxGrade: number };
type Session = {
  lesson: { courseName: string; class: { name: string }; timeSlot: { name: string; startTime: string; endTime: string }; teacher: { firstName: string; lastName: string } };
  date: string;
  students: Row[];
  dailyFactors?: DailyFactor[];
  factorGrades?: Array<{ factorId: string; studentId: string; value: number }>;
};

const STATUSES: Status[] = ["PRESENT", "ABSENT", "DELAY", "RUSH"];

function FactorFields({
  factors,
  studentId,
  values,
  onChange,
}: {
  factors: DailyFactor[];
  studentId: string;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  if (factors.length === 0) return null;
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {factors.map((factor) => (
        <label key={factor.id} className="text-xs text-muted">
          <span>{factor.name} ({factor.minGrade} تا {factor.maxGrade})</span>
          <input
            type="number"
            inputMode="decimal"
            min={factor.minGrade}
            max={factor.maxGrade}
            step="0.01"
            className="mt-1 w-full rounded-md border border-line bg-white px-2 py-1.5 text-sm text-ink"
            value={values[`${factor.id}:${studentId}`] ?? ""}
            onChange={(event) => onChange(`${factor.id}:${studentId}`, event.target.value)}
          />
        </label>
      ))}
    </div>
  );
}

export default function AttendanceClient() {
  const search = useSearchParams();
  const lessonId = search.get("lessonId") || "";
  const date = search.get("date") || "";
  const [session, setSession] = useState<Session | null>(null);
  const [records, setRecords] = useState<Record<string, { status: Status; justificationType?: string; justificationNote?: string }>>({});
  const [justFor, setJustFor] = useState<string | null>(null);
  const [notifySms, setNotifySms] = useState(false);
  const [studentQuery, setStudentQuery] = useState("");
  const [factorValues, setFactorValues] = useState<Record<string, string>>({});
  const { busy, error, success, run } = useBusy();

  useEffect(() => {
    if (!lessonId || !date) return;
    api<Session>(`/attendance/session?lessonId=${lessonId}&date=${date}`).then((data) => {
      setSession(data);
      const next: typeof records = {};
      for (const row of data.students) {
        next[row.student.id] = {
          status: row.attendance?.status || "PRESENT",
          justificationType: row.attendance?.justification?.type,
          justificationNote: row.attendance?.justification?.note || "",
        };
      }
      setRecords(next);
      const grades: Record<string, string> = {};
      for (const grade of data.factorGrades ?? []) {
        grades[`${grade.factorId}:${grade.studentId}`] = String(grade.value);
      }
      setFactorValues(grades);
    }).catch(() => undefined);
  }, [lessonId, date]);

  const counts = useMemo(() => {
    const values = Object.values(records);
    return {
      present: values.filter((v) => v.status === "PRESENT").length,
      absent: values.filter((v) => v.status === "ABSENT").length,
    };
  }, [records]);

  async function save() {
    await run(() => api("/attendance/bulk", {
      method: "PUT",
      body: JSON.stringify({
        lessonId,
        date,
        notifySms,
        records: Object.entries(records).map(([studentId, value]) => ({
          studentId,
          status: value.status,
          justificationType: value.status === "PRESENT" ? undefined : value.justificationType,
          justificationNote: value.justificationNote,
        })),
        factorGrades: (session?.dailyFactors ?? []).flatMap((factor) => (session?.students ?? []).map((row) => {
          const raw = factorValues[`${factor.id}:${row.student.id}`] ?? "";
          return {
            factorId: factor.id,
            studentId: row.student.id,
            value: raw.trim() === "" ? null : Number(raw),
          };
        })),
      }),
    }), "حضور و غیاب ذخیره شد");
  }

  const filteredStudents = useMemo(
    () => (session?.students ?? [])
      .filter((row) => includesQuery(studentQuery, fullName(row.student), row.student.nationalCode))
      .sort((a, b) => compareByLastName(a.student, b.student)),
    [session, studentQuery],
  );
  const students = usePagedItems(filteredStudents, studentQuery);

  if (!session) return <Loading label="در حال دریافت فهرست دانش‌آموزان..." />;

  return (
    <div>
      <PageHeader
        title={`حضور و غیاب ${session.lesson.courseName}`}
        subtitle={`${session.lesson.class.name} · ${session.date} · ${session.lesson.timeSlot.name} (${session.lesson.timeSlot.startTime} تا ${session.lesson.timeSlot.endTime}) · ${fullName(session.lesson.teacher)}`}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/schedule">بازگشت به برنامه</Link>
            </Button>
            <Button onClick={save} disabled={busy}>ذخیره</Button>
          </>
        }
      />
      <Alert message={error} />
      <Alert message={success} type="success" />
      <div className="mb-4 flex flex-wrap items-center gap-4 text-sm">
        <span>حاضر: {counts.present}</span>
        <span>غایب: {counts.absent}</span>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={notifySms} onChange={(e) => setNotifySms(e.target.checked)} />
          اطلاع‌رسانی پیامکی غیبت غیرموجه به والدین
        </label>
      </div>
      {session.students.length > 0 && (
        <div className="mb-3 max-w-sm">
          <Input placeholder="جستجو در دانش‌آموزان" value={studentQuery} onChange={(e) => setStudentQuery(e.target.value)} aria-label="جستجو در دانش‌آموزان" />
        </div>
      )}
      <div className="space-y-3 md:hidden">
        {students.items.map((row) => {
          const rec = records[row.student.id];
          return (
            <div key={row.student.id} className="official-card rounded-md p-4">
              <div className="font-bold text-navy">{fullName(row.student)}</div>
              <div className="mb-3 text-xs text-muted">{row.student.nationalCode}</div>
              <div className="flex flex-wrap gap-1">
                {STATUSES.map((status) => (
                  <button
                    key={status}
                    type="button"
                    aria-pressed={rec?.status === status}
                    className={cn(
                      "min-h-10 min-w-16 rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy",
                      rec?.status === status ? statusButtonClass[status].active : statusButtonClass[status].idle,
                    )}
                    onClick={() => setRecords({ ...records, [row.student.id]: { ...rec, status } })}
                  >
                    {STATUS_LABEL[status]}
                  </button>
                ))}
              </div>
              {rec?.status !== "PRESENT" && (
                <Button variant="outline" className="mt-3 w-full" onClick={() => setJustFor(row.student.id)}>
                  {rec?.justificationType ? JUST_LABEL[rec.justificationType] : "ثبت توجیه"}
                </Button>
              )}
              <FactorFields
                factors={session.dailyFactors ?? []}
                studentId={row.student.id}
                values={factorValues}
                onChange={(key, value) => setFactorValues({ ...factorValues, [key]: value })}
              />
            </div>
          );
        })}
      </div>
      <div className="official-card table-wrap hidden rounded-md md:block">
        <table className="data">
          <thead>
            <tr>
              <th>دانش‌آموز</th>
              <th>کد ملی</th>
              <th>وضعیت</th>
              <th>توجیه</th>
              {(session.dailyFactors ?? []).length > 0 && <th>نمره‌های روزانه</th>}
            </tr>
          </thead>
          <tbody>
            {students.items.map((row) => {
              const rec = records[row.student.id];
              return (
                <tr key={row.student.id}>
                  <td>{fullName(row.student)}</td>
                  <td>{row.student.nationalCode}</td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {STATUSES.map((status) => (
                        <button
                          key={status}
                          type="button"
                          aria-pressed={rec?.status === status}
                          className={cn(
                            "rounded-md px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy",
                            rec?.status === status ? statusButtonClass[status].active : statusButtonClass[status].idle,
                          )}
                          onClick={() => setRecords({ ...records, [row.student.id]: { ...rec, status } })}
                        >
                          {STATUS_LABEL[status]}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td>
                    {rec?.status !== "PRESENT" ? (
                      <Button variant="outline" onClick={() => setJustFor(row.student.id)}>
                        {rec?.justificationType ? JUST_LABEL[rec.justificationType] : "ثبت توجیه"}
                      </Button>
                    ) : "-"}
                  </td>
                  {(session.dailyFactors ?? []).length > 0 && (
                    <td>
                      <FactorFields
                        factors={session.dailyFactors ?? []}
                        studentId={row.student.id}
                        values={factorValues}
                        onChange={(key, value) => setFactorValues({ ...factorValues, [key]: value })}
                      />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={students.page} pageCount={students.pageCount} from={students.from} to={students.to} total={students.total} onPage={students.setPage} />
      <Modal open={!!justFor} title="توجیه غیبت / تأخیر / تعجیل" onClose={() => setJustFor(null)}>
        {justFor && (
          <div className="space-y-3">
            <Select
              label="نوع توجیه"
              value={records[justFor]?.justificationType || ""}
              onChange={(e) => setRecords({ ...records, [justFor]: { ...records[justFor], justificationType: e.target.value } })}
            >
              <option value="">بدون توجیه</option>
              {Object.entries(JUST_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
            <Textarea
              label="توضیحات"
              value={records[justFor]?.justificationNote || ""}
              onChange={(e) => setRecords({ ...records, [justFor]: { ...records[justFor], justificationNote: e.target.value } })}
            />
            <div className="flex justify-end">
              <Button onClick={() => setJustFor(null)}>تأیید</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
