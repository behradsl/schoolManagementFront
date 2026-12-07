"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import * as jalaali from "jalaali-js";
import { ChevronDown } from "lucide-react";
import { api } from "@/lib/api";
import { Alert, Button, Input, Loading, Modal, PageHeader, Select, Textarea, useBusy } from "@/components/ui";
import { ResponsiveRecords } from "@/components/responsive-records";
import { Pager, usePagedItems } from "@/components/pager";
import { JalaliDatePicker } from "@/components/jalali-date-picker";
import { toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/cn";

type Field = {
  name: string;
  kind: "scalar" | "enum" | "relation";
  type: string;
  isList: boolean;
  isRequired: boolean;
  isId: boolean;
};
type Model = { name: string; fields: Field[] };
type Catalog = { models: Model[]; enums: Record<string, string[]> };
type Template = {
  id: string;
  code: string | null;
  name: string;
  rootModel: string;
  phonePath: string;
  body: string;
  system: boolean;
};
type Filter = { path: string; op: "eq" | "contains" | "gte" | "lte"; value: string };
type PreviewProblem = { path: string | null; message: string };
type PreviewItem = { recordId: string; recordIds?: string[]; phone: string; text: string; problems: PreviewProblem[]; skipReason: string | null };
type Draft = { id?: string; name: string; rootModel: string; phonePath: string; body: string; system?: boolean };
type SmsLog = {
  id: string;
  phone: string;
  text: string;
  status: "SENT" | "FAILED" | "SKIPPED";
  recId: string | null;
  error: string | null;
  deliveryCode: string | null;
  deliveryLabel: string | null;
  templateName: string | null;
  createdAt: string;
};

const SEND_LABEL: Record<SmsLog["status"], string> = {
  SENT: "ارسال شد",
  FAILED: "ناموفق",
  SKIPPED: "ارسال نشد",
};

const FIELD_LABEL: Record<string, string> = {
  firstName: "نام",
  lastName: "نام خانوادگی",
  date: "تاریخ",
  status: "وضعیت",
  fatherPhoneNumber: "شماره پدر",
  motherPhoneNumber: "شماره مادر",
  guardianPhone: "شماره سرپرست",
  phoneNumber: "شماره تماس",
  courseName: "درس",
  name: "نام",
  nationalCode: "کد ملی",
  address: "نشانی",
  studentNumber: "شماره دانش‌آموزی",
  note: "توضیح",
  fatherFirstName: "نام پدر",
  fatherLastName: "نام خانوادگی پدر",
  motherFirstName: "نام مادر",
  motherLastName: "نام خانوادگی مادر",
  guardianName: "نام سرپرست",
  guardianLastName: "نام خانوادگی سرپرست",
  guardianAddress: "نشانی سرپرست",
  guardianRelation: "نسبت سرپرست",
  birthDate: "تاریخ تولد",
  smsNotifiedAt: "زمان پیامک قبلی",
  startDate: "تاریخ شروع",
  endDate: "تاریخ پایان",
  fieldOfStudy: "رشته",
  level: "پایه",
  teachingField: "رشته تدریس",
  personnelNumber: "شماره پرسنلی",
  description: "توضیح",
  student: "دانش‌آموز",
  class: "کلاس",
  lesson: "درس",
  teacher: "دبیر",
  studyYear: "سال تحصیلی",
  school: "مدرسه",
  classCycle: "سیکل کلاس",
  timeSlot: "زنگ",
  justification: "دلیل غیبت",
  cycle: "سیکل",
};
const MODEL_LABEL: Record<string, string> = {
  AttendanceRecord: "حضور و غیاب",
  Student: "دانش‌آموز",
  Teacher: "دبیر",
  SchoolClass: "کلاس",
  ClassStudent: "عضویت کلاس",
  Lesson: "درس",
  StudyYear: "سال تحصیلی",
  School: "مدرسه",
  ClassCycle: "سیکل کلاس",
  Cycle: "سیکل",
  TimeSlot: "زنگ",
  Justification: "دلیل غیبت",
  User: "کاربر",
  GradeEntry: "نمره",
  GradeFactor: "عامل نمره",
  ManagerFactor: "عامل مدیر",
};
const VALUE_LABEL: Record<string, string> = {
  PRESENT: "حاضر",
  ABSENT: "غایب",
  DELAY: "تأخیر",
  RUSH: "تعجیل",
  SICKNESS: "استعلاجی",
  PARENT_REQUEST: "هماهنگی والدین",
  MANAGER_REQUEST: "درخواست مدیریت",
  OTHER: "سایر",
  true: "بله",
  false: "خیر",
};
const RECORD_KEY = "sms-record-ids";

function modelOf(catalog: Catalog | null, name: string) {
  return catalog?.models.find((model) => model.name === name);
}

function modelLabel(name: string) {
  return MODEL_LABEL[name] ?? name;
}

function absencePreset() {
  const today = jalaali.toJalaali(new Date());
  const start = `${today.jy}/${String(today.jm).padStart(2, "0")}/01`;
  const end = `${today.jy}/${String(today.jm).padStart(2, "0")}/${String(today.jd).padStart(2, "0")}`;
  return { "status:eq": "ABSENT", "date:gte": start, "date:lte": end, "justified:eq": "false", "informed:eq": "false" };
}

function pathLabel(path: string) {
  return path.split(".").map((part) => FIELD_LABEL[part] ?? part).join(" › ");
}

function leaf(catalog: Catalog, root: string, path: string) {
  const parts = path.split(".");
  let current = root;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const field = modelOf(catalog, current)?.fields.find((item) => item.name === parts[index]);
    if (!field || field.kind !== "relation") return undefined;
    current = field.type;
  }
  return modelOf(catalog, current)?.fields.find((item) => item.name === parts[parts.length - 1]);
}

function pathsOf(catalog: Catalog, root: string, stringsOnly = false) {
  const found: string[] = [];
  const walk = (modelName: string, prefix: string, seen: Set<string>) => {
    if (seen.has(modelName)) return;
    const model = modelOf(catalog, modelName);
    if (!model) return;
    const nextSeen = new Set(seen);
    nextSeen.add(modelName);
    for (const field of model.fields) {
      if (field.name === "createdAt" || field.name === "updatedAt" || field.name === "smsNotifiedAt" || field.name === "informedAt" || field.name === "informedChannel" || field.name === "informedNote" || field.isId || field.name.endsWith("Id")) continue;
      const path = prefix ? `${prefix}.${field.name}` : field.name;
      if (field.kind === "relation") {
        if (!field.isList && path.split(".").length < 5) walk(field.type, path, nextSeen);
        continue;
      }
      if (field.isList) continue;
      if (stringsOnly && !(field.kind === "scalar" && field.type === "String")) continue;
      found.push(path);
    }
  };
  walk(root, "", new Set());
  return found;
}

function reachedModels(catalog: Catalog, root: string, used: string[]) {
  const models = new Set<string>([root]);
  for (const path of used) {
    let current = root;
    const parts = path.split(".");
    for (let index = 0; index < parts.length - 1; index += 1) {
      const field = modelOf(catalog, current)?.fields.find((item) => item.name === parts[index]);
      if (!field || field.kind !== "relation") break;
      current = field.type;
      models.add(current);
    }
  }
  return models;
}

function filterPaths(catalog: Catalog, template: Template) {
  const allowed = reachedModels(catalog, template.rootModel, [template.phonePath, ...tokens(template.body)]);
  return pathsOf(catalog, template.rootModel).filter((path) => {
    const parts = path.split(".");
    let current = template.rootModel;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const field = modelOf(catalog, current)?.fields.find((item) => item.name === parts[index]);
      if (!field) return false;
      current = field.type;
    }
    return allowed.has(current);
  }).sort((left, right) => filterRank(left) - filterRank(right) || left.localeCompare(right));
}

function filterRank(path: string) {
  const name = path.split(".").pop() ?? "";
  if (name === "date") return 0;
  if (name === "status") return 1;
  if (name === "lastName" || name === "firstName" || name === "name") return 2;
  return 3;
}

function tokens(body: string) {
  return [...body.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g)].map((match) => match[1]);
}

function sentWhen(iso: string) {
  const date = new Date(iso);
  const j = jalaali.toJalaali(date);
  const clock = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return toPersianDigits(`${j.jy}/${String(j.jm).padStart(2, "0")}/${String(j.jd).padStart(2, "0")} ${clock}`);
}

function deliveryText(row: SmsLog) {
  if (row.deliveryLabel) return row.deliveryLabel;
  if (row.status !== "SENT") return "—";
  if (!row.recId || !/^\d{11,}$/.test(row.recId)) return "آزمایشی";
  return "بررسی نشده";
}

function PreviewGroup({ title, items, empty, broken }: { title: string; items: PreviewItem[]; empty: string; broken?: boolean }) {
  const paged = usePagedItems(items, items.map((item) => item.recordId).join(","));
  return (
    <section className="space-y-2">
      <h3 className="font-bold text-navy">{title} ({toPersianDigits(String(items.length))})</h3>
      {items.length ? paged.items.map((item) => (
        <div key={`${broken ? "broken" : "ready"}-${item.recordId}`} className={cn("rounded-md border p-3 text-sm", broken ? "border-danger/40" : "border-line")}>
          <div className="text-muted">{item.phone ? toPersianDigits(item.phone) : "بدون شماره"}</div>
          {broken ? (
            <ul className="mt-1 list-disc ps-5 text-danger">
              {item.problems.map((problem) => <li key={`${problem.path ?? "text"}-${problem.message}`}>{problem.message}</li>)}
            </ul>
          ) : null}
          {item.text ? <div className={cn("mt-1", broken && "text-muted")}>{item.text}</div> : null}
        </div>
      )) : <p className="text-sm text-muted">{empty}</p>}
      <Pager page={paged.page} pageCount={paged.pageCount} from={paged.from} to={paged.to} total={paged.total} onPage={paged.setPage} />
    </section>
  );
}

function PreviewLists({ items }: { items: PreviewItem[] }) {
  const ready = items.filter((item) => !item.problems?.length);
  const broken = items.filter((item) => item.problems?.length);
  if (!items.length) return <p className="text-sm text-muted">رکوردی با این فیلتر پیدا نشد.</p>;
  return (
    <div className="space-y-4">
      <PreviewGroup title="قابل ارسال" items={ready} empty="مورد معتبری برای ارسال نیست." />
      <PreviewGroup title="نیاز به اصلاح" items={broken} empty="همه موارد این پیش‌نمایش قابل ارسال هستند." broken />
    </div>
  );
}

function emptyDraft(root = ""): Draft {
  return { name: "", rootModel: root, phonePath: "", body: "" };
}

export default function SmsPage() {
  const search = useSearchParams();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [tab, setTab] = useState<"single" | "templates" | "log">("templates");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tokenPath, setTokenPath] = useState("");
  const [draftMessage, setDraftMessage] = useState("");
  const [active, setActive] = useState<Template | null>(null);
  const [recordIds, setRecordIds] = useState<string[]>([]);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [preview, setPreview] = useState<{ capped: boolean; items: PreviewItem[] } | null>(null);
  const [confirming, setConfirming] = useState<"batch" | "single" | null>(null);
  const [sendProgress, setSendProgress] = useState("");
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const [log, setLog] = useState<SmsLog[] | null>(null);
  const [logNotice, setLogNotice] = useState("");
  const consumedLink = useRef(false);
  const { error, success, setError, setSuccess, busy, loading, loadData, run } = useBusy(true);

  function loadTemplates() {
    return loadData(async () => {
      const [nextCatalog, nextTemplates] = await Promise.all([
        api<Catalog>("/sms/catalog"),
        api<Template[]>("/sms/templates"),
      ]);
      setCatalog(nextCatalog);
      setTemplates(nextTemplates);
    });
  }

  useEffect(() => {
    loadTemplates().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (consumedLink.current || !templates.length) return;
    const code = search.get("template");
    if (!code) return;
    const template = templates.find((item) => item.code === code);
    if (!template) return;
    consumedLink.current = true;
    const raw = sessionStorage.getItem(RECORD_KEY);
    sessionStorage.removeItem(RECORD_KEY);
    let ids: string[] = [];
    try {
      const parsed = raw ? JSON.parse(raw) as unknown : [];
      ids = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      ids = [];
    }
    setTab("templates");
    setActive(template);
    setRecordIds(ids);
    setFiltersOpen(false);
    setFilterValues(ids.length || template.code !== "absence" ? {} : absencePreset());
    setPreview(null);
    if (!ids.length) return;
    api<{ capped: boolean; items: PreviewItem[] }>(`/sms/templates/${template.id}/preview`, {
      method: "POST",
      body: JSON.stringify({ filters: [], recordIds: ids }),
    }).then(setPreview).catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : "خطا");
    });
  }, [search, templates, setError]);

  const phonePaths = useMemo(
    () => (catalog && draft?.rootModel ? pathsOf(catalog, draft.rootModel, true) : []),
    [catalog, draft?.rootModel],
  );
  const tokenPaths = useMemo(
    () => (catalog && draft?.rootModel ? pathsOf(catalog, draft.rootModel) : []),
    [catalog, draft?.rootModel],
  );
  const activeFilters = useMemo(
    () => (catalog && active ? filterPaths(catalog, active) : []),
    [catalog, active],
  );

  function updateFilter(patch: Record<string, string>) {
    setPreview(null);
    setFilterValues((current) => ({ ...current, ...patch }));
  }

  function chosenFilters(): Filter[] {
    if (!catalog || !active) return [];
    const filters: Filter[] = [];
    for (const path of activeFilters) {
      const field = leaf(catalog, active.rootModel, path);
      if (!field) continue;
      const ops: Filter["op"][] = field.type === "DateTime" ? ["gte", "lte"] : field.type === "String" && field.kind === "scalar" ? ["contains"] : ["eq"];
      for (const op of ops) {
        const value = filterValues[`${path}:${op}`]?.trim();
        if (value) filters.push({ path, op, value });
      }
    }
    if (active.rootModel === "AttendanceRecord") {
      for (const path of ["justified", "informed"] as const) {
        const value = filterValues[`${path}:eq`]?.trim();
        if (value) filters.push({ path, op: "eq", value });
      }
    }
    return filters;
  }

  async function saveDraft() {
    if (!draft) return;
    setDraftMessage("");
    const body = { name: draft.name, rootModel: draft.rootModel, phonePath: draft.phonePath, body: draft.body };
    try {
      await run(() => api(draft.id ? `/sms/templates/${draft.id}` : "/sms/templates", {
        method: draft.id ? "PATCH" : "POST",
        body: JSON.stringify(body),
      }));
      setDraft(null);
      setSuccess(draft.id ? "قالب ویرایش شد" : "قالب ذخیره شد");
      await loadTemplates();
    } catch (caught) {
      setError("");
      setDraftMessage(caught instanceof Error ? caught.message : "خطا");
    }
  }

  async function removeTemplate(template: Template) {
    try {
      await run(() => api(`/sms/templates/${template.id}`, { method: "DELETE" }));
      if (active?.id === template.id) setActive(null);
      setSuccess("قالب حذف شد");
      await loadTemplates();
    } catch {
      return;
    }
  }

  async function runPreview(template = active, ids = recordIds) {
    if (!template) return;
    setPreview(null);
    try {
      const result = await run(() => api<{ capped: boolean; items: PreviewItem[] }>(`/sms/templates/${template.id}/preview`, {
        method: "POST",
        body: JSON.stringify({ filters: chosenFilters(), recordIds: ids }),
      }));
      if (result) setPreview(result);
    } catch {
      return;
    }
  }

  async function sendPreview() {
    if (!active || !preview) return;
    const ready = preview.items.filter((item) => !item.problems?.length);
    if (!ready.length) return;
    const groups = ready.map((item) => ({
      key: item.recordId,
      ids: item.recordIds?.length ? item.recordIds : item.recordId ? [item.recordId] : [],
    }));
    const complete = groups.length > 0 && groups.every((group) => group.ids.length > 0);
    const filters = chosenFilters();
    const chunks = complete
      ? Array.from({ length: Math.ceil(groups.length / 20) }, (_, index) => groups.slice(index * 20, index * 20 + 20))
      : [groups];
    setConfirming(null);
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    const delivered = new Set<string>();
    try {
      await run(async () => {
        for (let index = 0; index < chunks.length; index += 1) {
          const chunk = chunks[index];
          const done = Math.min(ready.length, delivered.size + chunk.length);
          setSendProgress(`در حال ارسال ${toPersianDigits(String(done))} از ${toPersianDigits(String(ready.length))}`);
          const result = await api<{ sent: number; failed: number; skipped: number }>(`/sms/templates/${active.id}/send`, {
            method: "POST",
            body: JSON.stringify({ filters, recordIds: complete ? chunk.flatMap((group) => group.ids) : recordIds }),
          });
          sent += result.sent;
          failed += result.failed;
          skipped += result.skipped;
          if (complete) chunk.forEach((group) => delivered.add(group.key));
        }
      });
      setPreview(null);
      setRecordIds([]);
      setSendProgress("");
      setSuccess(`ارسال شد: ${toPersianDigits(String(sent))}، ناموفق: ${toPersianDigits(String(failed))}، اصلاح‌نشده: ${toPersianDigits(String(skipped))}`);
    } catch (caught) {
      setSendProgress("");
      if (delivered.size) {
        setPreview((current) => current ? { ...current, items: current.items.filter((item) => !delivered.has(item.recordId)) } : current);
        const reason = caught instanceof Error ? caught.message : "خطا";
        setError(`بخشی از پیام‌ها ارسال شد: ${toPersianDigits(String(sent))}. ${reason}`);
      }
    }
  }

  async function loadLog() {
    const rows = await run(() => api<SmsLog[]>("/sms/messages"));
    if (rows) setLog(rows);
  }

  async function refreshLog() {
    setLogNotice("");
    try {
      const result = await run(() => api<{ checked: number; updated: number; remaining: number; notice: string | null }>("/sms/messages/refresh", { method: "POST" }));
      if (!result) return;
      if (result.notice) setLogNotice(result.notice);
      else setSuccess(`وضعیت ${toPersianDigits(String(result.checked))} پیام بررسی شد`);
      await loadLog();
    } catch {
      return;
    }
  }

  async function sendSingle() {
    setConfirming(null);
    try {
      const result = await run(() => api<{ sent: number; failed: number }>(`/sms/messages`, {
        method: "POST",
        body: JSON.stringify({ phone, text }),
      }));
      if (!result) return;
      setPhone("");
      setText("");
      setSuccess(result.sent ? "پیامک ارسال شد" : "پیامک ارسال نشد");
    } catch {
      return;
    }
  }

  if (loading && !catalog) return <Loading label="در حال دریافت قالب‌های پیامک..." />;

  return (
    <div>
      <PageHeader
        title="پیامک"
        subtitle="ارسال یک پیام، یا قالب‌هایی که شماره و متن را از داده‌های فعلی مدرسه می‌خوانند."
      />
      <Alert message={error} />
      {success && <Alert message={success} type="success" />}
      <div className="mb-4 flex flex-wrap gap-2">
        <Button variant={tab === "templates" ? "primary" : "outline"} onClick={() => setTab("templates")}>قالب‌ها</Button>
        <Button variant={tab === "single" ? "primary" : "outline"} onClick={() => setTab("single")}>ارسال تکی</Button>
        <Button variant={tab === "log" ? "primary" : "outline"} onClick={() => { setTab("log"); loadLog().catch(() => undefined); }}>وضعیت ارسال</Button>
      </div>
      {tab === "log" ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted">نتیجه ارسال ذخیره می‌شود. وضعیت رسیدن به گوشی با بروزرسانی از ملی‌پیامک خوانده می‌شود.</p>
            <Button variant="outline" onClick={() => refreshLog()} disabled={busy}>بروزرسانی وضعیت</Button>
          </div>
          {logNotice && <Alert message={logNotice} />}
          <ResponsiveRecords
            rows={log ?? []}
            rowKey={(row) => row.id}
            empty="هنوز پیامکی ارسال نشده است."
            columns={[
              { id: "when", header: "زمان", cell: (row) => sentWhen(row.createdAt) },
              { id: "template", header: "قالب", cell: (row) => row.templateName || "ارسال تکی" },
              { id: "phone", header: "شماره", primary: true, cell: (row) => row.phone ? toPersianDigits(row.phone) : "بدون شماره" },
              { id: "text", header: "متن", cell: (row) => <span className="line-clamp-2">{row.text}</span> },
              { id: "send", header: "نتیجه ارسال", cell: (row) => SEND_LABEL[row.status] },
              { id: "delivery", header: "وضعیت تحویل", cell: (row) => deliveryText(row) },
              { id: "error", header: "توضیح", cell: (row) => row.error || "—" },
            ]}
          />
        </section>
      ) : tab === "single" ? (
        <section className="official-card grid max-w-2xl gap-3 rounded-md p-4">
          <Input label="شماره موبایل" value={phone} onChange={(event) => setPhone(event.target.value)} />
          <Textarea label="متن پیامک" value={text} onChange={(event) => setText(event.target.value)} />
          <div className="flex justify-end">
            <Button onClick={() => setConfirming("single")} disabled={busy || !phone.trim() || !text.trim()}>ارسال</Button>
          </div>
        </section>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={() => {
              setDraftMessage("");
              setTokenPath("");
              setDraft(emptyDraft(catalog?.models[0]?.name ?? ""));
            }}>قالب جدید</Button>
          </div>
          <div className="grid gap-3">
            {templates.map((template) => (
              <article key={template.id} className="official-card rounded-md p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h2 className="font-bold text-navy">{template.name}{template.system ? " · پیش‌فرض" : ""}</h2>
                    <p className="mt-1 text-sm text-muted">{modelLabel(template.rootModel)} · {pathLabel(template.phonePath)}</p>
                    <p className="mt-2 text-sm">{template.body}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => {
                      setActive(template);
                      setRecordIds([]);
                      setPreview(null);
                      setFiltersOpen(false);
                      setFilterValues(template.code === "absence" ? absencePreset() : {});
                    }}>ارسال</Button>
                    <Button variant="outline" onClick={() => {
                      setDraftMessage("");
                      setTokenPath("");
                      setDraft(template);
                    }}>ویرایش</Button>
                    {!template.system && <Button variant="outline" onClick={() => removeTemplate(template)}>حذف</Button>}
                  </div>
                </div>
              </article>
            ))}
          </div>
          {active && catalog && (
            <section className="official-card space-y-4 rounded-md p-4">
              <h2 className="font-bold text-navy">ارسال {active.name}</h2>
              {recordIds.length > 0 && (
                <p className="text-sm text-muted">
                  {active?.code === "absence"
                    ? "فقط دانش‌آموزانی که در اولین درس روز غایب بوده‌اند. برای هر کدام در هر روز یک پیامک ارسال می‌شود."
                    : `${recordIds.length.toLocaleString("fa-IR")} رکورد از گزارش انتخاب شده است.`}
                </p>
              )}
              <div>
                <button
                  type="button"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((open) => !open)}
                  className="flex min-h-11 w-full items-center justify-between rounded-md border border-line bg-paper px-3 py-2 text-sm font-bold text-navy"
                >
                  <span>فیلترها{Object.values(filterValues).some((value) => value.trim()) ? ` (${toPersianDigits(String(Object.values(filterValues).filter((value) => value.trim()).length))})` : ""}</span>
                  <ChevronDown size={16} aria-hidden="true" className={cn("shrink-0 transition-transform", filtersOpen && "rotate-180")} />
                </button>
              </div>
              {filtersOpen && <div className="grid gap-3 md:grid-cols-2">
                {active.rootModel === "AttendanceRecord" && (
                  <>
                    <Select label="توجیه" value={filterValues["justified:eq"] ?? ""} onChange={(event) => updateFilter({ "justified:eq": event.target.value })}>
                      <option value="">همه</option>
                      <option value="true">توجیه‌شده</option>
                      <option value="false">توجیه‌نشده</option>
                    </Select>
                    <Select label="اطلاع به ولی" value={filterValues["informed:eq"] ?? ""} onChange={(event) => updateFilter({ "informed:eq": event.target.value })}>
                      <option value="">همه</option>
                      <option value="true">اطلاع داده شده</option>
                      <option value="false">اطلاع داده نشده</option>
                    </Select>
                  </>
                )}
                {activeFilters.map((path) => {
                  const field = leaf(catalog, active.rootModel, path);
                  if (!field) return null;
                  if (field.type === "DateTime") {
                    return (
                      <div key={path} className="grid gap-2 sm:grid-cols-2">
                        <JalaliDatePicker label={`${pathLabel(path)} از`} value={filterValues[`${path}:gte`] ?? ""} onChange={(value) => updateFilter({ [`${path}:gte`]: value })} />
                        <JalaliDatePicker label={`${pathLabel(path)} تا`} value={filterValues[`${path}:lte`] ?? ""} onChange={(value) => updateFilter({ [`${path}:lte`]: value })} />
                      </div>
                    );
                  }
                  if (field.kind === "enum" || field.type === "Boolean") {
                    const values = field.kind === "enum" ? catalog.enums[field.type] ?? [] : ["true", "false"];
                    return (
                      <Select key={path} label={pathLabel(path)} value={filterValues[`${path}:eq`] ?? ""} onChange={(event) => updateFilter({ [`${path}:eq`]: event.target.value })}>
                        <option value="">همه</option>
                        {values.map((value) => <option key={value} value={value}>{VALUE_LABEL[value] ?? value}</option>)}
                      </Select>
                    );
                  }
                  const op = field.type === "String" ? "contains" : "eq";
                  return (
                    <Input
                      key={path}
                      label={pathLabel(path)}
                      value={filterValues[`${path}:${op}`] ?? ""}
                      onChange={(event) => updateFilter({ [`${path}:${op}`]: event.target.value })}
                    />
                  );
                })}
              </div>}
              <div className="flex flex-wrap justify-end gap-2">
                {recordIds.length > 0 && <Button variant="outline" onClick={() => { setRecordIds([]); setPreview(null); }}>حذف انتخاب گزارش</Button>}
                <Button variant="outline" onClick={() => setActive(null)}>بستن</Button>
                <Button variant="outline" onClick={() => runPreview()} disabled={busy}>پیش‌نمایش</Button>
                <Button onClick={() => setConfirming("batch")} disabled={busy || !preview?.items.some((item) => !item.problems?.length)}>
                  ارسال {toPersianDigits(String(preview?.items.filter((item) => !item.problems?.length).length ?? 0))} مورد معتبر
                </Button>
              </div>
              {sendProgress && <p className="text-sm text-navy">{sendProgress}</p>}
              {preview?.capped && <p className="text-sm text-muted">فقط ۲۰۰ مورد جدیدتر بررسی شده است.</p>}
              {preview && <PreviewLists items={preview.items} />}
            </section>
          )}
        </div>
      )}
      <Modal open={!!draft} title={draft?.id ? "ویرایش قالب" : "قالب جدید"} message={draftMessage} onClose={() => setDraft(null)}>
        {draft && catalog && (
          <div className="space-y-3">
            <Input label="نام قالب" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <Select label="موجودیت" value={draft.rootModel} onChange={(event) => setDraft({ ...draft, rootModel: event.target.value, phonePath: "" })} disabled={draft.system}>
              {catalog.models.map((model) => <option key={model.name} value={model.name} data-hint={model.name}>{modelLabel(model.name)}</option>)}
            </Select>
            <Select label="شماره تماس" value={draft.phonePath} onChange={(event) => setDraft({ ...draft, phonePath: event.target.value })}>
              <option value="">انتخاب کنید</option>
              {phonePaths.map((path) => <option key={path} value={path}>{pathLabel(path)}</option>)}
            </Select>
            <Textarea label="متن پیامک" value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
            <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              <Select label="افزودن فیلد" value={tokenPath} onChange={(event) => setTokenPath(event.target.value)}>
                <option value="">انتخاب کنید</option>
                {tokenPaths.map((path) => <option key={path} value={path}>{pathLabel(path)}</option>)}
              </Select>
              <Button variant="outline" onClick={() => {
                if (!tokenPath) return;
                setDraft({ ...draft, body: `${draft.body}${draft.body ? " " : ""}{{${tokenPath}}}` });
              }}>درج در متن</Button>
            </div>
            <p className="text-xs text-muted">فیلدها هنگام ارسال از پایگاه داده خوانده می‌شوند. فیلترها از همین موجودیت و فیلدهای انتخاب‌شده ساخته می‌شوند.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDraft(null)}>انصراف</Button>
              <Button onClick={saveDraft} disabled={busy || !draft.name.trim() || !draft.phonePath || !draft.body.trim()}>ذخیره</Button>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={confirming !== null} title="تأیید ارسال" onClose={() => { if (!busy) setConfirming(null); }}>
        <p className="text-sm">
          {confirming === "single"
            ? "این پیامک ارسال می‌شود و از اعتبار ملی‌پیامک کم می‌شود."
            : `${toPersianDigits(String(preview?.items.filter((item) => !item.problems?.length).length ?? 0))} پیامک ارسال می‌شود و از اعتبار ملی‌پیامک کم می‌شود. موارد ناقص ارسال نمی‌شوند.`}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirming(null)} disabled={busy}>انصراف</Button>
          <Button onClick={() => { if (confirming === "single") void sendSingle(); else void sendPreview(); }} disabled={busy}>ارسال</Button>
        </div>
      </Modal>
    </div>
  );
}
