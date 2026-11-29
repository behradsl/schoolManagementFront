"use client";

import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Alert, Button, FormGrid, Input, Loading, Modal, PageHeader, Textarea, useBusy } from "@/components/ui";
import { JalaliDatePicker } from "@/components/jalali-date-picker";
import { ResponsiveRecords } from "@/components/responsive-records";

type School = { id: string; name: string; address?: string | null };
type StudyYear = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  _count?: { classes: number };
};
type EducationField = { id: string; name: string };
type EducationCatalog = {
  stages: Array<{ id: string; name: string; grades: Array<EducationField & { needsField: boolean }> }>;
  branches: Array<{
    id: string;
    name: string;
    note?: string | null;
    groups: Array<{ id: string; name: string; fields: EducationField[] }>;
    fields: EducationField[];
  }>;
  gradeIds: string[];
  fieldIds: string[];
};

function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

export default function SchoolPage() {
  const [school, setSchool] = useState<School | null>(null);
  const [years, setYears] = useState<StudyYear[]>([]);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<StudyYear | null>(null);
  const [yearName, setYearName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [catalog, setCatalog] = useState<EducationCatalog | null>(null);
  const [gradeIds, setGradeIds] = useState<string[]>([]);
  const [fieldIds, setFieldIds] = useState<string[]>([]);
  const { busy, error, success, run, loading, loadData } = useBusy(true);

  async function load() {
    await loadData(async () => {
      const [schoolRow, yearRows, education] = await Promise.all([
        api<School>("/school"),
        api<StudyYear[]>("/study-years"),
        api<EducationCatalog>("/school/education"),
      ]);
      setSchool(schoolRow);
      setName(schoolRow.name);
      setAddress(schoolRow.address ?? "");
      setYears(yearRows);
      setCatalog(education);
      setGradeIds(education.gradeIds);
      setFieldIds(education.fieldIds);
    }).catch(() => undefined);
  }
  useEffect(() => { load().catch(() => undefined); }, []);

  async function saveSchool(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const saved = await api<School>("/school", {
        method: "PATCH",
        body: JSON.stringify({ name, address }),
      });
      setSchool(saved);
    }, "اطلاعات مدرسه ذخیره شد");
  }

  function startYear(row?: StudyYear) {
    setEditing(row ?? null);
    setYearName(row?.name ?? "");
    setStartDate(row?.startDate ?? "");
    setEndDate(row?.endDate ?? "");
    setOpen(true);
  }

  async function removeYear(id: string) {
    if (!confirm("حذف این سال تحصیلی؟")) return;
    await run(async () => {
      await api(`/study-years/${id}`, { method: "DELETE" });
      await load();
    }, "سال تحصیلی حذف شد");
  }

  const selectedGrades = catalog?.stages.flatMap((stage) => stage.grades).filter((grade) => gradeIds.includes(grade.id)) ?? [];
  const fieldSelection = selectedGrades.some((grade) => grade.needsField);

  function changeGrade(id: string) {
    const next = toggleId(gradeIds, id);
    setGradeIds(next);
    const stillNeedsField = catalog?.stages.flatMap((stage) => stage.grades).some((grade) => next.includes(grade.id) && grade.needsField);
    if (!stillNeedsField) setFieldIds([]);
  }

  async function saveEducation(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const saved = await api<EducationCatalog>("/school/education", {
        method: "PUT",
        body: JSON.stringify({ gradeIds, fieldIds: fieldSelection ? fieldIds : [] }),
      });
      setCatalog(saved);
      setGradeIds(saved.gradeIds);
      setFieldIds(saved.fieldIds);
    }, "پایه‌ها و رشته‌های مدرسه ذخیره شد");
  }

  async function saveYear(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const payload = { name: yearName, startDate, endDate };
      if (editing) await api(`/study-years/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      else await api("/study-years", { method: "POST", body: JSON.stringify(payload) });
      setOpen(false);
      await load();
    }, "سال تحصیلی ذخیره شد");
  }

  return (
    <div>
      <PageHeader
        title="مدرسه و سال تحصیلی"
        subtitle="نام مدرسه در صفحه ورود و هدر سامانه نمایش داده می‌شود. کلاس‌ها به سال تحصیلی وابسته هستند."
      />
      <Alert message={error} />
      <Alert message={success} type="success" />
      {loading ? <Loading label="در حال دریافت اطلاعات مدرسه..." /> : (
      <>
      <section className="official-card mb-6 rounded-md p-5">
        <h2 className="mb-4 font-bold text-navy">مشخصات مدرسه</h2>
        <FormGrid onSubmit={saveSchool}>
          <Input label="نام مدرسه" value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="md:col-span-2">
            <Textarea label="نشانی" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div className="md:col-span-2 flex justify-end">
            <Button disabled={busy}>ذخیره مدرسه</Button>
          </div>
        </FormGrid>
      </section>
      <section className="official-card mb-6 rounded-md p-5">
        <h2 className="font-bold text-navy">مقاطع، پایه‌ها و رشته‌ها</h2>
        <p className="mb-4 text-sm text-muted">از ساختار رسمی آموزش و پرورش انتخاب کنید. دانش‌آموز و کلاس فقط با همین پایه‌ها و رشته‌ها ثبت می‌شوند.</p>
        <form onSubmit={saveEducation} className="space-y-4">
          {catalog?.stages.map((stage) => (
            <details key={stage.id} open className="rounded-md border border-line">
              <summary className="cursor-pointer px-3 py-2 font-bold text-navy">{stage.name}</summary>
              <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">
                {stage.grades.map((grade) => (
                  <label key={grade.id} className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                    <input type="checkbox" checked={gradeIds.includes(grade.id)} onChange={() => changeGrade(grade.id)} />
                    {grade.name}
                  </label>
                ))}
              </div>
            </details>
          ))}
          {fieldSelection && catalog?.branches.map((branch) => (
            <details key={branch.id} open className="rounded-md border border-line">
              <summary className="cursor-pointer px-3 py-2 font-bold text-navy">{branch.name}</summary>
              <div className="space-y-3 p-3">
                {branch.note && <p className="text-sm text-muted">{branch.note}</p>}
                {branch.fields.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {branch.fields.map((field) => (
                      <label key={field.id} className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                        <input type="checkbox" checked={fieldIds.includes(field.id)} onChange={() => setFieldIds(toggleId(fieldIds, field.id))} />
                        {field.name}
                      </label>
                    ))}
                  </div>
                )}
                {branch.groups.map((group) => (
                  <div key={group.id}>
                    <h3 className="mb-2 text-sm font-bold text-navy">{group.name}</h3>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {group.fields.map((field) => (
                        <label key={field.id} className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                          <input type="checkbox" checked={fieldIds.includes(field.id)} onChange={() => setFieldIds(toggleId(fieldIds, field.id))} />
                          {field.name}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          ))}
          <div className="flex justify-end">
            <Button disabled={busy}>ذخیره پایه‌ها و رشته‌ها</Button>
          </div>
        </form>
      </section>
      <section className="official-card rounded-md p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-bold text-navy">سال‌های تحصیلی</h2>
            <p className="text-sm text-muted">برای هر سال یک بازه تاریخ تعریف کنید؛ کلاس ریاضی ۲ در ۱۴۰۵-۱۴۰۶ از همان کلاس در ۱۴۰۶-۱۴۰۷ جداست.</p>
          </div>
          <Button onClick={() => startYear()}>سال تحصیلی جدید</Button>
        </div>
        <ResponsiveRecords
          rows={years}
          rowKey={(year) => year.id}
          empty="سال تحصیلی تعریف نشده است."
          columns={[
            { id: "name", header: "نام", primary: true, cell: (year) => year.name },
            { id: "start", header: "از تاریخ", cell: (year) => year.startDate },
            { id: "end", header: "تا تاریخ", cell: (year) => year.endDate },
            { id: "classes", header: "تعداد کلاس", cell: (year) => year._count?.classes ?? 0 },
          ]}
          actions={(year) => (
            <>
              <Button variant="outline" onClick={() => startYear(year)}>ویرایش</Button>
              <Button variant="danger" onClick={() => removeYear(year.id)}>حذف</Button>
            </>
          )}
        />
      </section>
      </>
      )}
      <Modal open={open} title={editing ? "ویرایش سال تحصیلی" : "ثبت سال تحصیلی"} onClose={() => setOpen(false)}>
        <FormGrid onSubmit={saveYear}>
          <Alert message={error} inline className="md:col-span-2" />
          <Input label="نام سال تحصیلی" value={yearName} onChange={(e) => setYearName(e.target.value)} required placeholder="1405-1406" />
          <JalaliDatePicker label="تاریخ شروع" value={startDate} onChange={setStartDate} />
          <JalaliDatePicker label="تاریخ پایان" value={endDate} onChange={setEndDate} />
          <div className="md:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>انصراف</Button>
            <Button disabled={busy}>ذخیره</Button>
          </div>
        </FormGrid>
      </Modal>
    </div>
  );
}
