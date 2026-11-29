"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, downloadFile, getStoredUser } from "@/lib/api";
import { Alert, Button, Input, Loading, Modal, PageHeader, Select, Textarea, useBusy } from "@/components/ui";
import { JalaliDatePicker } from "@/components/jalali-date-picker";
import { ResponsiveRecords } from "@/components/responsive-records";
import { JUST_LABEL, fullName } from "@/lib/format";

type ReportMode = "all" | "absent";

type Report = {
  summary: { total: number; present: number; absent: number; delay: number; rush: number; justified: number };
  rows: Array<{
    id: string;
    date: string;
    status: string;
    statusLabel: string;
    courseName: string;
    student: { firstName: string; lastName: string; nationalCode: string };
    class: { name: string };
    teacher: { firstName: string; lastName: string };
    timeSlot: { name: string; startTime: string; endTime: string };
    justification?: { type: string; typeLabel: string; note?: string | null } | null;
  }>;
};

type ReportOptions = {
  students: Array<{ id: string; firstName: string; lastName: string; nationalCode: string }>;
  timeSlots: Array<{ name: string; startTime: string; endTime: string }>;
};

export default function ReportsPage() {
  const [role, setRole] = useState<"ADMIN" | "TEACHER" | null>(null);
  const [mode, setMode] = useState<ReportMode>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [classId, setClassId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [timeSlotName, setTimeSlotName] = useState("");
  const [courseName, setCourseName] = useState("");
  const [classes, setClasses] = useState<Array<{ id: string; name: string }>>([]);
  const [teachers, setTeachers] = useState<Array<{ id: string; firstName: string; lastName: string }>>([]);
  const [options, setOptions] = useState<ReportOptions>({ students: [], timeSlots: [] });
  const [data, setData] = useState<Report | null>(null);
  const [justFor, setJustFor] = useState<Report["rows"][number] | null>(null);
  const [justType, setJustType] = useState("");
  const [justNote, setJustNote] = useState("");
  const [justMessage, setJustMessage] = useState("");
  const router = useRouter();
  const { error, success, setError, setSuccess, loading, loadData, run } = useBusy(true);

  useEffect(() => {
    const stored = getStoredUser();
    setRole(stored?.role ?? null);
    api<Array<{ id: string; name: string }>>("/classes").then(setClasses).catch(() => undefined);
    api<ReportOptions>("/reports/options").then(setOptions).catch(() => undefined);
    if (stored?.role === "ADMIN") {
      api<Array<{ id: string; firstName: string; lastName: string }>>("/teachers").then(setTeachers).catch(() => undefined);
    }
  }, []);

  function query() {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    if (classId) qs.set("classId", classId);
    if (teacherId) qs.set("teacherId", teacherId);
    if (studentId) qs.set("studentId", studentId);
    if (timeSlotName) qs.set("timeSlotName", timeSlotName);
    if (courseName) qs.set("courseName", courseName);
    if (mode === "absent") qs.set("status", "ABSENT");
    return qs.toString();
  }

  async function load() {
    await loadData(async () => {
      setData(await api<Report>(`/reports/attendance?${query()}`));
    });
  }

  useEffect(() => { load().catch(() => undefined); }, [mode]);

  function openJustification(row: Report["rows"][number]) {
    setJustMessage("");
    setJustType(row.justification?.type || "");
    setJustNote(row.justification?.note || "");
    setJustFor(row);
  }

  async function saveJustification() {
    if (!justFor) return;
    setJustMessage("");
    try {
      if (!justType) {
        await run(() => api(`/attendance/${justFor.id}/justification`, { method: "DELETE" }));
        setSuccess("توجیه برداشته شد");
      } else {
        await run(() => api(`/attendance/${justFor.id}/justification`, {
          method: "POST",
          body: JSON.stringify({ type: justType, note: justNote }),
        }));
        setSuccess("توجیه ثبت شد");
      }
      setJustFor(null);
      await load();
    } catch (caught) {
      setError("");
      setJustMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  function openAbsenceSms() {
    const ids = (data?.rows ?? []).filter((row) => row.status === "ABSENT").map((row) => row.id);
    if (!ids.length) {
      setError("غیبتی در این فهرست برای ارسال نیست");
      return;
    }
    sessionStorage.setItem("sms-record-ids", JSON.stringify(ids.slice(0, 200)));
    router.push("/sms?template=absence");
  }

  const filePrefix = mode === "absent" ? "absence-report" : "attendance-report";

  return (
    <div>
      <PageHeader
        title={mode === "absent" ? "گزارش غیبت دانش‌آموزان" : "گزارش حضور و غیاب"}
        subtitle="بر اساس بازه تاریخ، ساعت آموزشی، کلاس، دبیر و دانش‌آموز — خروجی PDF و اکسل"
        actions={
          <>
            {role === "ADMIN" && <Button variant="outline" onClick={openAbsenceSms}>ارسال پیامک غیبت</Button>}
            <Button variant="outline" onClick={() => downloadFile(`/reports/attendance/excel?${query()}`, `${filePrefix}.xlsx`)}>خروجی اکسل</Button>
            <Button onClick={() => downloadFile(`/reports/attendance/pdf?${query()}`, `${filePrefix}.pdf`)}>خروجی PDF</Button>
          </>
        }
      />
      <Alert message={error} />
      {success && <Alert message={success} type="success" />}
      <div className="mb-4 flex flex-wrap gap-2">
        <Button variant={mode === "all" ? "primary" : "outline"} onClick={() => { setMode("all"); }}>همه وضعیت‌ها</Button>
        <Button variant={mode === "absent" ? "primary" : "outline"} onClick={() => { setMode("absent"); }}>فقط غیبت</Button>
      </div>
      <div className="official-card mb-6 grid grid-cols-1 gap-3 rounded-md p-4 md:grid-cols-3">
        <JalaliDatePicker label="از تاریخ" value={from} onChange={setFrom} />
        <JalaliDatePicker label="تا تاریخ" value={to} onChange={setTo} />
        <Select label="ساعت آموزشی" value={timeSlotName} onChange={(e) => setTimeSlotName(e.target.value)}>
          <option value="">همه ساعت‌ها</option>
          {options.timeSlots.map((slot) => (
            <option key={`${slot.name}-${slot.startTime}`} value={slot.name}>
              {slot.name} ({slot.startTime} تا {slot.endTime})
            </option>
          ))}
        </Select>
        <Select label="کلاس" value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">همه</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select label="دانش‌آموز" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
          <option value="">همه دانش‌آموزان</option>
          {options.students.map((s) => (
            <option key={s.id} value={s.id}>{fullName(s)} — {s.nationalCode}</option>
          ))}
        </Select>
        {role === "ADMIN" && (
          <Select label="دبیر" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
            <option value="">همه</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{fullName(t)}</option>)}
          </Select>
        )}
        <Input label="نام درس" value={courseName} onChange={(e) => setCourseName(e.target.value)} />
        <div className="flex items-end"><Button onClick={load}>اعمال فیلتر</Button></div>
      </div>
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          {(mode === "absent"
            ? [
                ["غایب", data.summary.absent],
                ["موجه", data.summary.justified],
                ["غیرموجه", data.summary.absent - data.summary.justified],
              ]
            : [
                ["کل", data.summary.total],
                ["حاضر", data.summary.present],
                ["غایب", data.summary.absent],
                ["تأخیر", data.summary.delay],
                ["تعجیل", data.summary.rush],
              ]
          ).map(([label, value]) => (
            <div key={String(label)} className="official-card rounded-md p-3">
              <div className="text-xs text-muted">{label}</div>
              <div className="text-xl font-bold text-navy">{value}</div>
            </div>
          ))}
        </div>
      )}
      {loading ? <Loading label="در حال تهیه گزارش..." /> : (
      <ResponsiveRecords
        rows={data?.rows ?? []}
        rowKey={(row) => row.id}
        empty="برای این بازه و ساعت آموزشی رکوردی یافت نشد."
        columns={[
          { id: "date", header: "تاریخ", primary: true, cell: (row) => row.date },
          { id: "student", header: "دانش‌آموز", cell: (row) => fullName(row.student) },
          { id: "class", header: "کلاس", cell: (row) => row.class.name },
          { id: "course", header: "درس", cell: (row) => row.courseName },
          { id: "teacher", header: "دبیر", cell: (row) => fullName(row.teacher) },
          { id: "slot", header: "ساعت", cell: (row) => `${row.timeSlot.name} (${row.timeSlot.startTime} تا ${row.timeSlot.endTime})` },
          { id: "status", header: "وضعیت", cell: (row) => row.statusLabel },
          { id: "just", header: "توجیه", cell: (row) => row.justification?.typeLabel || "-" },
        ]}
        actions={role === "ADMIN" ? (row) => (
          row.status === "PRESENT" ? null : (
            <Button variant="outline" onClick={() => openJustification(row)}>
              {row.justification ? "ویرایش توجیه" : "ثبت توجیه"}
            </Button>
          )
        ) : undefined}
      />
      )}
      <Modal open={!!justFor} title="توجیه غیبت / تأخیر / تعجیل" message={justMessage} onClose={() => { setJustFor(null); setJustMessage(""); }}>
        <div className="space-y-3">
          <Select label="نوع توجیه" value={justType} onChange={(event) => setJustType(event.target.value)}>
            <option value="">بدون توجیه</option>
            {Object.entries(JUST_LABEL).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
          <Textarea label="توضیحات" value={justNote} onChange={(event) => setJustNote(event.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setJustFor(null); setJustMessage(""); }}>انصراف</Button>
            <Button onClick={saveJustification}>ذخیره</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
