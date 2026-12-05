# ตารางไซส์เสื้อใหม่ (S–4XL) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** เปลี่ยนตารางไซส์เสื้อค่ายเป็นตารางที่จะผลิตจริง (S–4XL, 7 ไซส์) และย้ายไซส์ของผู้สมัครเดิมให้ได้เสื้อรอบอกเท่ากับที่เลือกไว้ตอนสมัคร โดยเก็บไซส์เดิมไว้ให้ผู้สมัครและพี่ค่ายเห็น

**Architecture:** migration `000022` เพิ่มคอลัมน์ `applicants.shirt_size_legacy` แล้วย้ายไซส์เดิมตามรอบอก (ทำครั้งเดียว re-run แล้วไม่ย้ายซ้ำ) และเปลี่ยน CHECK เป็น 7 ไซส์ใหม่ backend รับเฉพาะ 7 ไซส์ ส่ง `shirtSizeLegacy` ในผลค้นด้วยรหัสและ response ของแอดมิน ล้างค่านี้เมื่อแอดมินเปลี่ยนไซส์หรือติ๊ก "ยืนยันกับน้องแล้ว" frontend ใช้ตารางใหม่ทุกจุด `/status` แสดงข้อความว่าไซส์ถูกปรับ และ `/admin` แสดงรายชื่อที่พี่ค่ายต้องติดต่อ

**Tech Stack:** Go (chi, pgx) + PostgreSQL 16 · Astro 7 + React 19 · `node:test`

**Spec:** คำขอของเจ้าของโครงการ 2026-12-03 (รูปตาราง S–4XL) + คำตอบ 4 ข้อในเซสชันนี้ (สรุปไว้ใน Global Constraints)

## Global Constraints

- ไซส์ที่รับได้: `S`, `M`, `L`, `XL`, `2XL`, `3XL`, `4XL` เท่านั้น (ตัด `SSS`, `SS`, `XS` ออก)
- ตารางใหม่ (นิ้ว) รอบอก: S 34 · M 36 · L 40 · XL 44 · 2XL 48 · 3XL 52 · 4XL 56 / ยาว: S 24 · M 26 · L 28 · XL 30 · 2XL 32 · 3XL 34 · **4XL 35** (เจ้าของโครงการยืนยันว่า 35 ถูกต้อง)
- ตารางเก่า (ใช้เฉพาะเพื่ออธิบายไซส์เดิม) รอบอก: SSS 30 · SS 32 · S 36 · M 40 · L 44 · XL 48 · 2XL 52 · 3XL 56 · 4XL 60
- การย้ายไซส์ (เจ้าของโครงการเลือก "เทียบตามรอบอก"): `SSS→S`, `SS→S`, `S→M`, `M→L`, `L→XL`, `XL→2XL`, `2XL→3XL`, `3XL→4XL`, `4XL→4XL`, `XS→S` (XS ไม่ควรมีในข้อมูล แต่ CHECK เดิมยอมให้มี)
- กลุ่ม "ต้องติดต่อน้อง" = ใบที่รอบอกเดิม ≠ รอบอกใหม่ (คือ SSS, SS, 4XL); `XS` ไม่มีในตารางเก่าที่ฟอร์มใช้ จึงไม่มีรอบอกให้เทียบ — ถ้าเจอใน DB ให้ย้ายเป็น S แต่ไม่แสดงข้อความ (ก่อน deploy ให้นับใน DB ว่ามีหรือไม่)
- ชื่อคอลัมน์บนเว็บใช้คำว่า **รอบอก (นิ้ว)** และ **ความยาว (นิ้ว)** เหมือนเดิม
- การแจ้งน้อง: ข้อความบน `/status` + พี่ค่ายติดต่อเอง **ไม่มีอีเมลอัตโนมัติ**
- ภาษาไทยห้ามใส่ `letter-spacing`; ตัวเลขห่อ Mono (`font-mono tabular-nums`); ห้ามเพิ่มสี/รัศมี/ฟอนต์ใหม่ ข้อความเตือนใช้ `--amber-text` (AGENTS.md §4.1, §5.3)
- ข้อมูลสุขภาพ/ข้อมูลส่วนบุคคลไม่เกี่ยวข้อง; `shirtSizeLegacy` ห้ามอยู่ในผลค้นด้วยเบอร์และ `/api/applications/public`
- ห้าม agent แตะ production server; deploy ทำตาม RUNBOOK โดยเจ้าของโครงการ
- Gate: `npm --prefix frontend run build`, `cd backend && go vet ./... && go test ./...`, `cd frontend && node --experimental-strip-types --test src/lib/*.test.ts` ผ่านทั้งหมด

## Review Focus

- **รัน migration ซ้ำ** (เช่น พี่ค่ายรันสองรอบ) → ต้องไม่ย้ายไซส์ซ้ำ (L→XL→2XL); ทดสอบใน Task 1
- **ใบที่ถูก soft-delete ที่มีไซส์ SSS/SS** → migration ต้องไม่ล้มเพราะ CHECK ใหม่; ทดสอบใน Task 1
- **หน้า `/register` เก่าที่ค้างในแท็บส่ง `SS` มาหลัง deploy** → ได้ `400 VALIDATION_ERROR` และหน้าแสดง "ขนาดเสื้อไม่ถูกต้อง กรุณาเลือกไซส์ใหม่อีกครั้ง" (ข้อความมีอยู่แล้วใน `RegisterSection.tsx:258`); ร่างใน `sessionStorage` ที่มี `SSS` ถูกล้างโดย `storage.ts:165` อยู่แล้ว — ทดสอบ backend ใน Task 2
- **แอดมินแก้ช่องอื่น (เช่น โรงเรียน) ของใบที่ถูกย้ายไซส์** → `shirtSizeLegacy` ต้องยังอยู่; เปลี่ยนไซส์หรือติ๊กยืนยัน → ล้าง; ทดสอบใน Task 2
- **ใบสมัครที่เข้ามาระหว่างรัน migration กับ deploy backend ใหม่** → ป้องกันด้วยขั้นตอนปิดรับฉุกเฉินใน RUNBOOK (Task 1) ไม่ใช่โค้ด

---

### Task 1: Migration `000022` + RUNBOOK

**Files:**
- Create: `backend/migrations/000022_shirt_size_chart_v2.up.sql`, `backend/migrations/000022_shirt_size_chart_v2.down.sql`
- Create: `backend/internal/repository/postgres/migration_000022_integration_test.go` (ทำตามรูปแบบของ `migration_000011_integration_test.go` — skip เมื่อไม่มี `TEST_DATABASE_DSN`)
- Modify: `deploy/RUNBOOK.md` (เพิ่มบล็อก `### Migration 000022` ต่อจาก `000021` และแก้ช่วง `000001`–`000021` → `000022` ที่บรรทัด 88 และ 294)

**Interfaces:**
- Produces: คอลัมน์ `applicants.shirt_size_legacy VARCHAR(10) NULL` (NULL = เลือกจากตารางใหม่ หรือพี่ค่ายยืนยันแล้ว); CHECK `applicants_shirt_size_check` = 7 ไซส์ใหม่

- [ ] **Step 1: เขียน integration test** `TestMigration000022_RemapsByChest`: สร้างแถวด้วย CHECK เดิม (ไซส์ `SSS`, `SS`, `S`, `M`, `L`, `XL`, `2XL`, `3XL`, `4XL` + หนึ่งแถว `SSS` ที่ `deleted_at` ไม่ว่าง) → รัน up → assert `shirt_size` ตาม mapping ใน Global Constraints และ `shirt_size_legacy` = ค่าเดิมทุกแถว → รัน up ซ้ำ → assert ค่าไม่เปลี่ยน → insert `SS` ต้อง error CHECK → รัน down → `shirt_size` = ค่าเดิม และคอลัมน์หายไป
- [ ] **Step 2: รัน test ให้ fail** — `cd backend && TEST_DATABASE_DSN=... go test ./internal/repository/postgres/ -run Migration000022` (ไม่มี Docker = SKIP; บันทึกไว้ในรายงานว่ายังไม่ได้รันกับ DB จริง)
- [ ] **Step 3: เขียน up** — ทั้งหมดใน `BEGIN; … COMMIT;` และใน `DO $$ … $$` ที่ทำงานเฉพาะเมื่อยังไม่มีคอลัมน์ `shirt_size_legacy` (`information_schema.columns`) เพื่อให้รันซ้ำแล้วไม่ย้ายซ้ำ: `DROP CONSTRAINT applicants_shirt_size_check` → `ADD COLUMN shirt_size_legacy VARCHAR(10) NULL` → `UPDATE applicants SET shirt_size_legacy = shirt_size, shirt_size = CASE shirt_size … END` (ทุกแถว รวมที่ soft-delete) → `ADD CONSTRAINT applicants_shirt_size_check CHECK (shirt_size IN ('S','M','L','XL','2XL','3XL','4XL'))`. คอมเมนต์หัวไฟล์อธิบายเหตุผล + mapping + วิธีรันบน volume เดิม (แบบ `000021`)
- [ ] **Step 4: เขียน down** — drop CHECK → `UPDATE applicants SET shirt_size = shirt_size_legacy WHERE shirt_size_legacy IS NOT NULL` → drop คอลัมน์ → CHECK เดิมของ `000009` (`'SSS','SS','XS','S','M','L','XL','2XL','3XL','4XL'`). คอมเมนต์: ใบที่สมัครหลัง `000022` จะคงป้ายใหม่ (ความหมายตามตารางใหม่) และไซส์ที่พี่ค่ายแก้หลัง migration จะหาย
- [ ] **Step 5: รัน test ให้ผ่าน** (หรือ SKIP พร้อมเหตุผล) และ `go vet ./...`
- [ ] **Step 6: RUNBOOK บล็อก `000022`** ตามรูปแบบ `000021` แต่ลำดับต่างออกไปเพราะ backend เดิมเขียนไซส์ตามตารางเก่า: (1) สำรอง DB (`cc25_db_pre000022_*.dump`) (2) เปิด "ปิดรับสมัครฉุกเฉิน" ใน `/admin` (3) `docker compose … build backend frontend` ขณะของเดิมยังทำงาน (4) รัน `000022` up (5) `up -d backend frontend` (6) ตรวจ: `select shirt_size_legacy, shirt_size, count(*) from applicants group by 1,2 order by 1` และ `/status` ของใบหนึ่ง (7) ปิด "ปิดรับฉุกเฉิน". ย้อนกลับ: deploy backend/frontend รุ่นก่อน แล้วรัน down
- [ ] **Step 7: Commit** `feat(db): shirt size chart v2 — remap by chest (migration 000022)`

### Task 2: Backend — ไซส์ใหม่, `shirtSizeLegacy`, ยืนยันไซส์

**Files:**
- Modify: `backend/internal/domain/applicant.go` (`Applicant` + `ProfileFields`)
- Modify: `backend/internal/repository/postgres/applicant_postgres.go` (select list `:807-831`, UPDATE profile `:303-317`)
- Modify: `backend/internal/repository/memory/memory_repos.go:314` (เลียนแบบกฎเดียวกัน)
- Modify: `backend/internal/service/applicant_service.go` (`ErrInvalidShirtSize` `:40`, `ApplicationResponse` `:146`, admin request `:1230`, `profileChanges`/`AdminUpdateProfile` `:1340-1376`, `baseResponse` `:1411`, `isValidShirtSize` `:1637`)
- Modify: `backend/docs/openapi.json` และ `backend/internal/docs/openapi.json` (enum ที่ `:1689`, `:1803` + ฟิลด์ใหม่; สองไฟล์ต้องเหมือนกัน)
- Test: `backend/internal/service/applicant_service_test.go` (แก้ `TestApplicantService_OfficialShirtSizes` `:517`) + ไฟล์ใหม่ `backend/internal/handler/shirt_size_test.go`

**Interfaces:**
- Consumes: คอลัมน์ `shirt_size_legacy` (Task 1)
- Produces:
  - `domain.Applicant.ShirtSizeLegacy *string` (`db:"shirt_size_legacy" json:"shirtSizeLegacy,omitempty"`)
  - `domain.ProfileFields.ClearShirtSizeLegacy bool`
  - admin PATCH profile body รับ `confirmShirtSize bool` (`json:"confirmShirtSize,omitempty"`)
  - `ApplicationResponse.ShirtSizeLegacy *string` (`json:"shirtSizeLegacy,omitempty"`) — ตั้งใน `baseResponse` จึงอยู่ทั้ง `toPublic` (ค้นด้วยรหัส) และ `toAdmin`; **ไม่เพิ่ม**ใน `PhoneLookupResponse` และ public list

- [ ] **Step 1: เขียน test ที่ fail**
  - `TestApplicantService_OfficialShirtSizes`: `sizes := []string{"S","M","L","XL","2XL","3XL","4XL"}` สมัครได้ทุกตัว; `SSS`, `SS`, `XS` → `service.ErrInvalidShirtSize`
  - `shirt_size_test.go` (handler + memory repo, ตั้ง `ShirtSizeLegacy` ของแถวโดยตรงผ่าน helper ของ test):
    - `TestShirtLegacy_VisibleToCodeAndAdminOnly`: ค้นด้วยรหัส → `shirtSizeLegacy == "L"`; admin list → `"L"`; ค้นด้วยเบอร์ → ไม่มีคีย์ `shirtSizeLegacy` ใน JSON; `/api/applications/public` → ไม่มีคีย์
    - `TestShirtLegacy_KeptOnUnrelatedEdit`: PATCH `{ school: "โรงเรียนใหม่" }` → legacy ยังเป็น `"L"`
    - `TestShirtLegacy_ClearedOnSizeChange`: PATCH `{ shirtSize: "2XL" }` → legacy `nil`, audit มี `shirtSizeLegacy` old `"L"` new `""`
    - `TestShirtLegacy_ClearedOnConfirm`: PATCH `{ confirmShirtSize: true }` ไม่มีช่องอื่น → `200`, legacy `nil`, มี audit; ใบที่ legacy เป็น `nil` + `confirmShirtSize: true` → ไม่มี audit (no-op)
    - `TestShirtSize_RejectsLegacyLabelOnSubmit`: `POST /api/applications` ด้วย `"SS"` → `400` `VALIDATION_ERROR`
- [ ] **Step 2: รันให้ fail** — `cd backend && go test ./internal/service/ ./internal/handler/ -run 'Shirt'`
- [ ] **Step 3: implement**
  - `isValidShirtSize`: 7 ไซส์ใหม่; ข้อความ `ErrInvalidShirtSize` = `"invalid shirt size (choose S, M, L, XL, 2XL, 3XL, 4XL)"`
  - `AdminUpdateProfile`: ถ้า `applicant.ShirtSizeLegacy != nil` และ (`req.ConfirmShirtSize` หรือไซส์เปลี่ยน) → เพิ่ม `changes["shirtSizeLegacy"] = {old: *legacy, new: ""}` ก่อนเช็ก `len(changes) == 0` และตั้ง `fields.ClearShirtSizeLegacy = true`
  - postgres UPDATE: `shirt_size_legacy = CASE WHEN $23::boolean THEN NULL ELSE shirt_size_legacy END`; memory repo ทำเหมือนกัน
  - openapi: enum 7 ไซส์, `shirtSizeLegacy` (string, optional, "ไซส์ตามตารางเก่าก่อน 000022 — มีเฉพาะผลค้นด้วยรหัสและแอดมิน"), `confirmShirtSize` (boolean) ใน admin profile request
- [ ] **Step 4: รันให้ผ่าน** — `cd backend && go vet ./... && go test ./...` (test ที่ใช้ `SSS`/`SS` อยู่เดิมต้องแก้เป็นไซส์ใหม่)
- [ ] **Step 5: Commit** `feat(api): S–4XL only, shirtSizeLegacy + admin size confirmation`

### Task 3: Frontend ข้อมูลกลาง — ตารางใหม่ + ตัวอธิบายการย้ายไซส์

**Files:**
- Modify: `frontend/src/lib/api.ts:115` (`ShirtSize`), `:201`/`:240` (`shirtSizeLegacy?: string` ใน type ผลค้นด้วยรหัสและ admin application), `:832` (`confirmShirtSize?: boolean` ใน `AdminProfilePayload`)
- Modify: `frontend/src/components/register/model.ts:73-99` (`SHIRT_SIZES`, `SIZE_CHEST`, `SIZE_LENGTH` ตาม Global Constraints; ลบคำว่า "IDO IDEA" ในคอมเมนต์ เขียนว่า "ตารางผลิตจริง 2026-12-03")
- Create: `frontend/src/lib/shirt-size.ts`, `frontend/src/lib/shirt-size.test.ts`

**Interfaces:**
- Produces (`lib/shirt-size.ts`):
  - `LEGACY_SIZE_CHEST: Readonly<Record<string, number>>` (ตารางเก่า 9 ไซส์ ไม่มี `XS`)
  - `type ShirtResize = { from: string; to: ShirtSize; fromChest: number; toChest: number; needsFollowUp: boolean }`
  - `describeShirtResize(legacy: string | null | undefined, current: ShirtSize): ShirtResize | null` — `null` เมื่อไม่มี legacy หรือ legacy ไม่รู้จัก; `needsFollowUp = fromChest !== toChest`

- [ ] **Step 1: เขียน test** `shirt-size.test.ts`: `describeShirtResize('L','XL')` → `{from:'L',to:'XL',fromChest:44,toChest:44,needsFollowUp:false}`; `('SSS','S')` → `fromChest 30, toChest 34, needsFollowUp true`; `('4XL','4XL')` → `60 → 56, true`; `(undefined,'M')` → `null`; `('ZZ','M')` → `null`; และ `SHIRT_SIZES` เท่ากับ 7 ไซส์ตามลำดับ, `SIZE_LENGTH['4XL'] === 35`
- [ ] **Step 2: รันให้ fail** — `cd frontend && node --experimental-strip-types --test src/lib/shirt-size.test.ts`
- [ ] **Step 3: implement** ตาม Interfaces (import `SIZE_CHEST` จาก `../components/register/model`)
- [ ] **Step 4: รันให้ผ่าน** + `cd frontend && npx tsc --noEmit` — แก้ type error ที่เกิดจาก union ที่แคบลง (mock ใน `api.ts` ใช้ XL/M/L อยู่แล้ว)
- [ ] **Step 5: Commit** `feat(web): S–4XL size chart + legacy resize helper`

### Task 4: Frontend หน้าผู้สมัคร — `/register`, `/status`, ข้อความ

**Files:**
- Modify: `frontend/src/components/register/SizeChips.tsx` (7 ชิป — ตรวจการเลื่อน pill ของ GSAP และการขึ้นบรรทัดที่ 360px)
- Modify: `frontend/src/components/RegisterSection.tsx:1350-1378` (ตารางไซส์อ่านจาก constant อยู่แล้ว — ตรวจว่าไม่มีความกว้างที่ผูกกับ 9 แถว)
- Modify: `frontend/src/components/status/StatusDashboard.tsx:925-940` (ข้อความการปรับไซส์ใต้บรรทัดไซส์)
- Modify: `frontend/src/components/HomePage.astro:350`, `frontend/src/components/GuidePage.astro:181`, `frontend/src/components/StatusSection.tsx:822` (`SSS–4XL` → `S–4XL`)

**Interfaces:**
- Consumes: `describeShirtResize`, `ShirtResize` (Task 3); `app.shirtSizeLegacy` (Task 2/3)

- [ ] **Step 1: StatusDashboard** — เมื่อ `describeShirtResize(app.shirtSizeLegacy, app.shirtSize)` ไม่เป็น `null` แสดง `<p>` ใต้บรรทัดไซส์ (ตัวเลขและป้ายไซส์ห่อ `font-mono tabular-nums`):
  - `needsFollowUp === false`: "ตารางไซส์เสื้อปรับตามโรงงานผลิตจริง ระบบเปลี่ยนไซส์ของน้องจาก {from} เป็น {to} เพื่อให้ได้รอบอก {toChest} นิ้วเท่าที่เลือกไว้ หากต้องการเปลี่ยนไซส์ ติดต่อพี่ค่าย"
  - `needsFollowUp === true` (สี `--amber-text`): "ไซส์ {from} (รอบอก {fromChest} นิ้ว) ไม่มีในตารางใหม่ ระบบปรับเป็น {to} (รอบอก {toChest} นิ้ว) ไว้ก่อน พี่ค่ายจะติดต่อเพื่อยืนยันไซส์"
- [ ] **Step 2: แก้ข้อความ `SSS–4XL` 3 จุด** และ grep ซ้ำ `SSS` ใน `frontend/src` ต้องไม่เหลือ (ยกเว้น `lib/shirt-size.ts` และ test)
- [ ] **Step 3: ตรวจด้วยตา** — `npm --prefix frontend run dev` + backend in-memory: `/register` Step 03 และ `/status` (ใบที่ตั้ง legacy ผ่าน in-memory) ที่ 360px และ 1440px ทั้ง Light/Dark; `scrollWidth == clientWidth`; คีย์บอร์ดเลือกชิปได้ครบ 7; reduced motion ไม่มี pill ค้าง
- [ ] **Step 4: `npm --prefix frontend run build`** ผ่าน 0 error
- [ ] **Step 5: Commit** `feat(web): S–4XL on register/status, resize note on /status`

### Task 5: Frontend `/admin` — ยืนยันไซส์, รายชื่อที่ต้องติดต่อ, CSV

**Files:**
- Modify: `frontend/src/components/AdminProfileEditor.tsx:559-568` (ข้อความไซส์เดิม + checkbox) และ `:401-419` (payload)
- Modify: `frontend/src/lib/applicant-tools.ts` (`listShirtFollowUps`, คอลัมน์ CSV) + `frontend/src/lib/applicant-tools.test.ts`
- Modify: `frontend/src/components/admin/AdminLogistics.tsx:236-380` (การ์ด "ต้องติดต่อเรื่องไซส์เสื้อ")

**Interfaces:**
- Consumes: `describeShirtResize` (Task 3), `confirmShirtSize` (Task 2)
- Produces: `listShirtFollowUps(apps: readonly Application[]): Array<{ id: string; fullName: string; nickname: string; phone: string; resize: ShirtResize }>` — เฉพาะใบที่ถือที่นั่ง (`holdsSeat`) และ `resize.needsFollowUp`, เรียงตาม `createdAt`

- [ ] **Step 1: เขียน test** ใน `applicant-tools.test.ts`: `listShirtFollowUps` คืนเฉพาะ `PASSED`/`CONFIRMED` ที่ legacy `SSS`/`SS`/`4XL` (ไม่รวม `L→XL`, ไม่รวม `FORFEITED`, ไม่รวมใบที่ไม่มี legacy); CSV header มี `ไซส์เดิม (ตารางเก่า)` เป็นคอลัมน์สุดท้าย และค่าว่างเมื่อไม่มี legacy
- [ ] **Step 2: รันให้ fail** — `cd frontend && node --experimental-strip-types --test src/lib/applicant-tools.test.ts`
- [ ] **Step 3: implement**
  - `applicant-tools.ts`: `listShirtFollowUps` + คอลัมน์ CSV ต่อท้าย (ผ่าน `sanitizeCsvCell` ตามเดิม)
  - `AdminProfileEditor`: ถ้ามี legacy แสดงใต้ select "เดิมเลือก {from} ตามตารางเก่า (รอบอก {fromChest} นิ้ว) ระบบปรับเป็น {to}" + checkbox "ยืนยันไซส์กับน้องแล้ว" (state ในฟอร์ม, ส่ง `confirmShirtSize: true` เฉพาะเมื่อติ๊ก; ทำให้ฟอร์ม dirty)
  - `AdminLogistics`: การ์ดใต้ตารางไซส์ หัวข้อ "ต้องติดต่อเรื่องไซส์เสื้อ (N คน)" รายการชื่อ (ชื่อเล่น) · `{from} → {to}` · รอบอก `{fromChest} → {toChest}` นิ้ว · เบอร์เป็นลิงก์ `tel:`; ไม่มีรายการ = ไม่แสดงการ์ด; ใช้คลาส/โทเค็นที่ไฟล์ใช้อยู่แล้ว
- [ ] **Step 4: รันให้ผ่าน** + `npm --prefix frontend run build`; ตรวจ `/admin#logistics` และแผงแก้ไขที่ 390px และ 1440px
- [ ] **Step 5: Commit** `feat(admin): shirt size follow-up list, confirm checkbox, legacy CSV column`

### Task 6: เอกสาร + gate สุดท้าย

**Files:**
- Modify: `AGENTS.md` — §0.2 (`/register` ไซส์, contract `POST /api/applications` รายการไซส์, admin profile `confirmShirtSize`, `shirtSizeLegacy` ในผลค้นด้วยรหัส, `/admin` การ์ดติดต่อเรื่องไซส์ + CSV), §0.3 "เสื้อค่าย" (S–4XL ตารางใหม่ + mapping + วันที่ 2026-12-03), §1.1 (migrations `000001`–`000022`), §9.1 Step 03
- Modify: `CLAUDE_REVAMP_HANDOFF.md` บล็อก RESUME HERE (ไฟล์ git-ignore — แก้บนดิสก์เท่านั้น)

- [ ] **Step 1: แก้เอกสาร** ตามรายการด้านบน
- [ ] **Step 2: Gate เต็ม** — `cd backend && go vet ./... && go test ./...`; `cd frontend && npx tsc --noEmit && npm run build && node --experimental-strip-types --test src/lib/*.test.ts`; ผลทั้งหมดผ่าน (ระบุว่า Postgres integration test รันหรือ SKIP)
- [ ] **Step 3: Commit** `docs: shirt size chart v2 (AGENTS.md, RUNBOOK)`
