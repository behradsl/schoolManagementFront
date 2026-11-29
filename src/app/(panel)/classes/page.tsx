"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Alert, Button, FormGrid, Input, Loading, Modal, PageHeader, Select, useBusy } from "@/components/ui";
import { ResponsiveRecords } from "@/components/responsive-records";

type StudyYear = { id: string; name: string; startDate: string; endDate: string };
type SchoolClass = {
  id: string;
  name: string;
  fieldOfStudy: string;
  level: string;
  gradeId?: string | null;
  fieldId?: string | null;
  studyYearId: string;
  studyingYearName?: string;
  studyYear?: StudyYear;
  _count?: { students: number };
};
type PlacementOptions = {
  grades: Array<{ id: string; name: string; stageName: string; needsField: boolean }>;
  fields: Array<{ id: string; name: string; branchName: string; groupName?: string | null }>;
};

const empty = { name: "", gradeId: "", fieldId: "", studyYearId: "" };

export default function ClassesPage() {
  const [rows, setRows] = useState<SchoolClass[]>([]);
  const [years, setYears] = useState<StudyYear[]>([]);
  const [yearId, setYearId] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SchoolClass | null>(null);
  const [form, setForm] = useState(empty);
  const [options, setOptions] = useState<PlacementOptions>({ grades: [], fields: [] });
  const { busy, error, success, loading, run, loadData } = useBusy(true);
  const selectedGrade = options.grades.find((grade) => grade.id === form.gradeId);

  async function load() {
    await loadData(async () => {
      const [classRows, yearRows, placement] = await Promise.all([
        api<SchoolClass[]>("/classes"),
        api<StudyYear[]>("/study-years"),
        api<PlacementOptions>("/school/education/options"),
      ]);
      setOptions(placement);
      const sortedYears = [...yearRows].sort((a, b) => b.startDate.localeCompare(a.startDate));
      setRows(classRows);
      setYears(sortedYears);
      setYearId((current) => current || sortedYears[0]?.id || "");
    }).catch(() => undefined);
  }
  useEffect(() => { load(); }, []);

  const filtered = useMemo(
    () => (yearId ? rows.filter((row) => row.studyYearId === yearId) : rows),
    [rows, yearId],
  );

  async function removeClass(id: string) {
    if (!confirm("حذف این کلاس؟")) return;
    await run(async () => {
      await api(`/classes/${id}`, { method: "DELETE" });
      await load();
    });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      if (editing) await api(`/classes/${editing.id}`, { method: "PATCH", body: JSON.stringify(form) });
      else await api("/classes", { method: "POST", body: JSON.stringify(form) });
      setOpen(false);
      await load();
    }, editing ? "کلاس ویرایش شد" : "کلاس ذخیره شد");
  }

  return (
    <div>
      <PageHeader
        title="کلاس‌ها"
        actions={<Button onClick={() => { setEditing(null); setForm({ ...empty, studyYearId: yearId || years[0]?.id || "" }); setOpen(true); }}>کلاس جدید</Button>}
      />
      <div className="mb-4 max-w-sm">
        <Select label="سال تحصیلی" value={yearId} onChange={(e) => setYearId(e.target.value)}>
          <option value="">همه سال‌ها</option>
          {years.map((year) => (
            <option key={year.id} value={year.id}>{year.name}</option>
          ))}
        </Select>
      </div>
      <Alert message={error} />
      {success && <Alert message={success} type="success" />}
      {years.length === 0 && !loading && (
        <Alert message="ابتدا از بخش مدرسه و سال تحصیلی، یک سال تحصیلی تعریف کنید." />
      )}
      {loading ? (
        <Loading label="در حال دریافت کلاس‌ها..." />
      ) : (
        <ResponsiveRecords
          rows={filtered}
          rowKey={(row) => row.id}
          empty="کلاسی برای این سال تحصیلی یافت نشد."
          columns={[
            { id: "name", header: "نام کلاس", primary: true, cell: (row) => row.name },
            { id: "field", header: "رشته", cell: (row) => row.fieldOfStudy },
            { id: "level", header: "پایه", cell: (row) => row.level },
            { id: "count", header: "تعداد دانش‌آموز", cell: (row) => row._count?.students ?? 0 },
          ]}
          actions={(row) => (
            <>
              <Button asChild variant="outline">
                <Link href={`/classes/${row.id}`}>فهرست دانش‌آموزان</Link>
              </Button>
              <Button variant="ghost" onClick={() => {
                setEditing(row);
                setForm({
                  name: row.name,
                  gradeId: row.gradeId ?? "",
                  fieldId: row.fieldId ?? "",
                  studyYearId: row.studyYearId,
                });
                setOpen(true);
              }}>ویرایش</Button>
              <Button variant="danger" onClick={() => removeClass(row.id)}>حذف</Button>
            </>
          )}
        />
      )}
      <Modal open={open} title={editing ? "ویرایش کلاس" : "ثبت کلاس"} onClose={() => setOpen(false)}>
        <FormGrid onSubmit={save}>
          <Alert message={error} inline className="md:col-span-2" />
          {options.grades.length === 0 && (
            <Alert message="ابتدا در مدرسه و سال تحصیلی، پایه‌ها و رشته‌های مدرسه را مشخص کنید." inline className="md:col-span-2" />
          )}
          {editing && !editing.gradeId && (
            <p className="md:col-span-2 text-sm text-muted">ثبت قبلی این کلاس: {editing.level} — {editing.fieldOfStudy}</p>
          )}
          <Input label="نام کلاس" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <Select label="پایه" value={form.gradeId} onChange={(e) => setForm({ ...form, gradeId: e.target.value, fieldId: "" })} required>
            <option value="">انتخاب پایه</option>
            {options.grades.map((grade) => (
              <option key={grade.id} value={grade.id}>{grade.stageName}، {grade.name}</option>
            ))}
          </Select>
          {selectedGrade?.needsField && (
            <Select label="رشته" value={form.fieldId} onChange={(e) => setForm({ ...form, fieldId: e.target.value })} required>
              <option value="">انتخاب رشته</option>
              {options.fields.map((field) => (
                <option key={field.id} value={field.id} data-hint={field.groupName || ""}>{field.branchName}، {field.name}</option>
              ))}
            </Select>
          )}
          <Select label="سال تحصیلی" value={form.studyYearId} onChange={(e) => setForm({ ...form, studyYearId: e.target.value })} required>
            <option value="">انتخاب سال تحصیلی</option>
            {years.map((year) => (
              <option key={year.id} value={year.id}>{year.name} ({year.startDate} تا {year.endDate})</option>
            ))}
          </Select>
          <div className="md:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>انصراف</Button>
            <Button disabled={busy || !form.studyYearId || !form.gradeId || (Boolean(selectedGrade?.needsField) && !form.fieldId)}>ذخیره</Button>
          </div>
        </FormGrid>
      </Modal>
    </div>
  );
}
