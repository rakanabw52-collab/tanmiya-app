-- ============================================================================
-- نظام هدف التنمية — مخطط قاعدة بيانات أرشيف المستندات الإلكتروني
-- للمراجعة فقط — لا يُطبَّق على قاعدة الإنتاج إلا بعد اعتماد أبو راكان.
-- يُطبَّق أولًا على فرع Supabase تجريبي (Branch) أو مشروع اختبار منفصل.
--
-- تنبيه معماري مهم:
--   النظام الحالي لا يستخدم UUID لمعرفات المشاريع/الفواتير، بل نصوص مثل
--   'proj_1779723928030_0v8v' و 'inv_1797233403350_x6cs' و 'buy_...'.
--   لذلك أعمدة الربط (project_id, invoice_id, ...) من نوع TEXT وليست UUID،
--   وبدون قيود مفتاح أجنبي صارمة تجاه جداول لا تملك مفاتيح أولية فعلية
--   (البيانات الحالية مخزّنة كـ JSONB في صفوف invoices/projects).
-- ============================================================================

-- واجهة مؤسسة واحدة (single-tenant) مثل بقية النظام، مع عمود entity للفصل مستقبلًا.
create schema if not exists hd_archive;

-- 1) التصنيفات (23 قسمًا) — تُدار من النظام، قابلة للتوسعة
create table if not exists hd_archive.document_categories (
  id            text primary key,              -- 'incoming','official','supplier_quote',...
  sort_order    int  not null default 0,
  name_ar       text not null,
  icon          text,
  color         text,
  number_prefix text,                           -- QT / PINV / SINV / CON ...
  active        boolean not null default true
);

-- 2) المستندات (البيانات الوصفية فقط — لا تُخزَّن الملفات هنا)
create table if not exists hd_archive.documents (
  id                        text primary key,            -- doc_<ts>_<rand> (نفس نمط النظام)
  entity_id                 text,                         -- للفصل بين المنشآت مستقبلًا
  archive_number            text not null,                -- الرقم الداخلي الفريد (QT-2026-0001)
  document_type             text references hd_archive.document_categories(id),
  original_document_number  text,                         -- رقم المستند الأصلي (رقم الفاتورة/العرض)
  document_date             date,
  valid_until               date,
  company_name              text,                         -- اسم الجهة الظاهر
  supplier_id               text,                         -- معرّف مورد (نصّي)
  customer_id               text,
  subtotal                  numeric(14,2),
  vat_rate                  numeric(5,2),
  vat_amount                numeric(14,2),
  total_with_vat            numeric(14,2),
  currency                  text not null default 'SAR',
  approval_status           text not null default 'draft',   -- draft|review|approved|rejected|superseded
  validity_status           text,                            -- محسوبة من valid_until وقت العرض
  payment_terms             text,
  delivery_days             int,
  shipping_cost             numeric(14,2),
  warranty                  text,
  keywords                  text,
  notes                     text,
  created_by                text,
  created_at                timestamptz not null default now(),
  updated_by                text,
  updated_at                timestamptz not null default now(),
  deleted_at                timestamptz,                   -- حذف ناعم (سلة المحذوفات)
  deleted_by                text
);
create index if not exists idx_doc_type        on hd_archive.documents(document_type);
create index if not exists idx_doc_date        on hd_archive.documents(document_date);
create index if not exists idx_doc_valid_until on hd_archive.documents(valid_until);
create index if not exists idx_doc_supplier    on hd_archive.documents(supplier_id);
create index if not exists idx_doc_deleted     on hd_archive.documents(deleted_at);
-- بحث نصّي عربي/إنجليزي
create index if not exists idx_doc_search on hd_archive.documents
  using gin (to_tsvector('simple',
    coalesce(archive_number,'')||' '||coalesce(original_document_number,'')||' '||
    coalesce(company_name,'')||' '||coalesce(keywords,'')||' '||coalesce(notes,'')));

-- 3) ملفات المستند الأصلية (قد يحمل المستند عدة إصدارات/ملفات)
create table if not exists hd_archive.document_files (
  id                text primary key,
  document_id       text not null references hd_archive.documents(id) on delete cascade,
  storage_backend   text not null default 'supabase',   -- supabase | onedrive | indexeddb
  storage_path      text,                               -- مسار داخل الحاوية أو OneDrive
  original_filename text,
  display_filename  text,
  mime_type         text,
  file_size         bigint,
  file_hash         text,                               -- بصمة SHA-256 لكشف التكرار
  version_number    int not null default 1,
  uploaded_by       text,
  uploaded_at       timestamptz not null default now(),
  upload_status     text not null default 'done'        -- pending|done|failed
);
create index if not exists idx_file_doc  on hd_archive.document_files(document_id);
create index if not exists idx_file_hash on hd_archive.document_files(file_hash);

-- 4) بنود المستند (أسعار/كميات — لمقارنة العروض وسجل أسعار المواد)
create table if not exists hd_archive.document_items (
  id            text primary key,
  document_id   text not null references hd_archive.documents(id) on delete cascade,
  material_id   text,   -- يرتبط بـ material_catalog(id) عبر منطق التطبيق (الجدول يُعرّف لاحقًا)
  item_code     text,
  description   text,
  specification text,
  quantity      numeric(14,3),
  unit          text,
  unit_price    numeric(14,2),
  discount      numeric(14,2),
  vat_amount    numeric(14,2),
  line_total    numeric(14,2)
);
create index if not exists idx_item_doc on hd_archive.document_items(document_id);
create index if not exists idx_item_mat on hd_archive.document_items(material_id);

-- 5) الربط بالمشاريع والفواتير والجهات (مستند واحد ← عدة جهات)
create table if not exists hd_archive.document_links (
  id          text primary key,
  document_id text not null references hd_archive.documents(id) on delete cascade,
  link_type   text not null,          -- project | invoice | purchase | claim | supplier | customer
  target_id   text not null,          -- المعرّف النصّي للهدف
  created_at  timestamptz not null default now()
);
create unique index if not exists idx_link_uniq on hd_archive.document_links(document_id,link_type,target_id);
create index if not exists idx_link_target on hd_archive.document_links(link_type,target_id);

-- 6) الإصدارات السابقة (سجل تاريخي للبيانات الوصفية)
create table if not exists hd_archive.document_versions (
  id          text primary key,
  document_id text not null references hd_archive.documents(id) on delete cascade,
  version_number int not null,
  snapshot    jsonb not null,         -- نسخة من بيانات المستند وقت الإصدار
  created_by  text,
  created_at  timestamptz not null default now()
);

-- 7) متطلبات اكتمال مستندات المشاريع
create table if not exists hd_archive.document_requirements (
  id            text primary key,
  project_id    text,                 -- فارغ = متطلب افتراضي عام
  document_type text references hd_archive.document_categories(id),
  required      boolean not null default true
);

-- 8) سجل العمليات (تدقيق)
create table if not exists hd_archive.document_audit_log (
  id          bigint generated always as identity primary key,
  document_id text,
  action      text not null,          -- add|update|delete|restore|approve|version|link
  detail      text,
  actor       text,
  at          timestamptz not null default now()
);
create index if not exists idx_audit_doc on hd_archive.document_audit_log(document_id);

-- 9) التنبيهات (صلاحية/نواقص)
create table if not exists hd_archive.document_alerts (
  id          text primary key,
  document_id text references hd_archive.documents(id) on delete cascade,
  alert_type  text not null,          -- expiry|missing|duplicate
  due_date    date,
  status      text not null default 'open',  -- open|dismissed|resolved
  created_at  timestamptz not null default now()
);

-- 10) دليل المواد الموحّد + سجل الأسعار التاريخي يُشتق من document_items
create table if not exists hd_archive.material_catalog (
  id            text primary key,
  name_ar       text not null,
  unit          text,
  specification text,
  category      text,
  created_at    timestamptz not null default now()
);

-- ============================================================================
-- حماية الصفوف (RLS) — مثل بقية جداول النظام: مستخدم موثّق بدور owner/accountant
-- ============================================================================
alter table hd_archive.documents              enable row level security;
alter table hd_archive.document_files          enable row level security;
alter table hd_archive.document_items          enable row level security;
alter table hd_archive.document_links          enable row level security;
alter table hd_archive.document_versions       enable row level security;
alter table hd_archive.document_requirements   enable row level security;
alter table hd_archive.document_audit_log      enable row level security;
alter table hd_archive.document_alerts         enable row level security;
alter table hd_archive.document_categories     enable row level security;
alter table hd_archive.material_catalog        enable row level security;

-- دالة الدور موجودة في النظام: public.hd_role() تُعيد دور المستخدم الحالي.
-- سياسة القراءة/الكتابة: owner/accountant فقط. (يُراجَع قبل التطبيق.)
do $$
declare t text;
begin
  foreach t in array array[
    'documents','document_files','document_items','document_links','document_versions',
    'document_requirements','document_alerts','material_catalog','document_categories'
  ] loop
    execute format($f$
      drop policy if exists hd_arch_rw on hd_archive.%I;
      create policy hd_arch_rw on hd_archive.%I
        for all to authenticated
        using (public.hd_role() in ('owner','accountant'))
        with check (public.hd_role() in ('owner','accountant'));
    $f$, t, t);
  end loop;
  -- سجل التدقيق: قراءة للمالك/المحاسب، لا حذف للمستخدم العادي
  execute $f$
    drop policy if exists hd_audit_ins on hd_archive.document_audit_log;
    create policy hd_audit_ins on hd_archive.document_audit_log
      for insert to authenticated with check (public.hd_role() in ('owner','accountant'));
    drop policy if exists hd_audit_sel on hd_archive.document_audit_log;
    create policy hd_audit_sel on hd_archive.document_audit_log
      for select to authenticated using (public.hd_role() in ('owner','accountant'));
  $f$;
end $$;

-- ============================================================================
-- تخزين الملفات (Supabase Storage) — يُفعَّل فقط عند اختيار خيار التخزين السحابي.
-- حاوية خاصة غير عامة، والوصول عبر روابط موقّعة قصيرة الصلاحية من الواجهة.
--   insert into storage.buckets (id,name,public) values ('documents','documents',false);
-- سياسات الوصول على storage.objects تُقيَّد على authenticated + hd_role().
-- مسار الملف: entity_id/document_id/version/file_id.ext
-- ============================================================================
