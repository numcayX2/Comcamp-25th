# นับถอยหลังสู่วันเปิดค่าย แทน Hero หน้าแรก (สลับจาก /admin) — Implementation Plan

> **อัปเดต 2026-12-17:** เจ้าของโครงการเปลี่ยนค่าเริ่มต้นเป็น `hero` (นับถอยหลังปิดจนกว่าพี่ค่ายเปิดใน `/admin`) — ค่า `countdown` ในแผนนี้ด้านล่างเป็นของเดิม
> สถานะ: **อนุมัติแล้ว 2026-12-16 — D1 = แนะนำ (ใส่ปุ่มสมัคร, migration ตั้งค่าเริ่มต้น `countdown`)** · ส่งงานแบบหลาย agent ขนานกัน แล้วรวมและตรวจที่ main agent

**Goal:** พี่ค่ายสลับส่วนบนสุดของหน้าแรกได้ 2 แบบจาก `/admin` → ตั้งค่า โดยไม่ต้อง deploy: `hero` (Hero เดิมทุกอย่าง) หรือ `countdown` (section นับถอยหลังสู่วันเปิดค่าย แทน Hero ทั้งก้อน) และตั้งวัน-เวลาเป้าหมายได้จากปฏิทินใน `/admin`

**Architecture:** migration `000024` เพิ่ม 2 คอลัมน์ใน `settings` (`home_hero_mode`, `camp_start_at`) → ส่งออกทาง `GET /api/settings/public` และ `GET/PATCH /api/admin/settings` (ไม่มี endpoint ใหม่) → หน้าแรก (static) ใช้สคริปต์ก่อน paint ตั้ง `html[data-home-mode]` จากค่าที่จำไว้ในเครื่อง (ไม่มี = `countdown`) แล้วแก้ตามค่าจริงเมื่อ API ตอบ; `#sec-hero` อยู่ใน DOM เสมอ (ซ่อนด้วย CSS) และ section ใหม่ `#sec-countdown` อยู่ข้างกัน; โมเดล 3D มี instance เดียว mount ใน section ที่มองเห็น

**Tech Stack:** Go (chi, pgx) + PostgreSQL 16 · Astro 7 + React 19 (`/admin`) · GSAP · Three.js (`hero-3d.js` เดิม) · `node:test`

## สิ่งที่ตัดสินแล้ว (เจ้าของโครงการ 2026-12-16)

| เรื่อง | คำตอบ |
|---|---|
| นับถึงอะไร | **วันเปิดค่าย** (ไม่ใช่วันปิดรับ ไม่ใช่ที่นั่ง) — ค่าเริ่มต้น ศ. 5 ก.พ. 2570 08:00 น. (เวลาลงทะเบียนตาม `camp-schedule.ts`) แก้ได้จากปฏิทินใน `/admin` |
| แทนที่แค่ไหน | แทน Hero **ทั้ง section** |
| ใครสลับ | พี่ค่าย กดเองใน `/admin` เท่านั้น (ไม่สลับอัตโนมัติตามเวลา) |
| แสดงอะไรก่อน API ตอบ | นับถอยหลัง (ถ้าเครื่องนั้นเคยเห็นค่าจริงแล้ว ใช้ค่าที่จำไว้) |
| นับถึง 0 แล้ว | ข้อความ "แล้วเจอกันที่ค่าย" (รายละเอียดด้านล่าง) ค้างไว้จนกว่าพี่ค่ายจะสลับกลับ |
| เนื้อหาใน section | ตัวนับ วัน : ชั่วโมง : นาที : วินาที · ชื่อค่าย Comcamp 25th · วันที่ + สถานที่ · ปุ่มตรวจสอบสถานะ + คู่มือ/สิ่งที่ต้องเตรียม · โมเดล 3D บอร์ด |
| อารมณ์ | ตื่นเต้น ชวนรอ คุยกับน้องที่ได้สิทธิ์แล้ว |
| กำหนดส่ง | เร็วที่สุด ใช้ agent หลายตัวขนานกัน |

## ต้องตัดสินก่อนเริ่ม

**D1 — ปุ่ม "สมัครค่าย" ใน section นับถอยหลัง ช่วงที่ยังเปิดรับ (ถึง 19 ธ.ค. 23:59 น.)** → **ตัดสินแล้ว: แนะนำ** — ปุ่ม `<a href="/register" data-register-link>สมัครค่าย</a>` (ไม่ใส่ `data-register-cta` เพื่อให้ `main.js` ไม่เขียนทับข้อความ) กฎ CSS เดิมใน `HomePage.astro` ซ่อนเองเมื่อ `data-reg-open` ≠ `true`; migration ค่าเริ่มต้น `countdown`
ตอนนี้ (16 ธ.ค.) ยังเหลือ 4 ที่นั่ง ถ้าเปิดโหมดนับถอยหลังก่อนปิดรับ ปุ่มสมัครหลักใน Hero จะหายไปจากหน้าจอแรก (ยังมีใน navbar และ section ล่าง)
- **แนะนำ:** ใส่ปุ่ม `สมัครค่าย` แบบเดียวกับ `[data-register-link]` เดิม — แสดงเฉพาะตอน `OPEN`/`ALMOST_FULL` และหายเองหลังปิดรับหรือเต็ม → migration ตั้งค่าเริ่มต้น `countdown` ได้เลย ไม่มีช่วงที่ผู้เข้าชมเห็นนับถอยหลังแวบก่อนสลับ
- ทางเลือก: ไม่ใส่ปุ่ม → migration ตั้งค่าเริ่มต้น `hero` และพี่ค่ายเปิดนับถอยหลังเองหลังปิดรับ (ผู้เข้าชมใหม่จะเห็นนับถอยหลังแวบ ≤ 1 วินาทีก่อนสลับเป็น Hero จนกว่าจะเปิด)

## Contract (ทุก slice ต้องตรงกันทุกตัวอักษร)

### DB — `backend/migrations/000024_home_countdown.{up,down}.sql`
```sql
ALTER TABLE settings
    ADD COLUMN IF NOT EXISTS home_hero_mode VARCHAR(16) NOT NULL DEFAULT 'countdown'
        CONSTRAINT settings_home_hero_mode_check CHECK (home_hero_mode IN ('hero', 'countdown')),
    ADD COLUMN IF NOT EXISTS camp_start_at TIMESTAMPTZ NOT NULL DEFAULT '2027-02-05 08:00:00+07';
```
down = `DROP COLUMN IF EXISTS` ทั้งสอง เพิ่มอย่างเดียว backend รุ่นเก่ารันต่อได้ (ไม่ select คอลัมน์ใหม่) → **รัน migration ก่อน build backend ใหม่**

### API (ยังเป็น 44 เส้นทาง)
- `domain.Settings`: `HomeHeroMode string` json `homeHeroMode`, `CampStartAt time.Time` json `campStartAt`
- `domain.PublicSettingsResponse`: `HomeHeroMode string` json `homeHeroMode` (`"hero"|"countdown"`), `CampStartAt string` json `campStartAt` (RFC3339)
- `service.UpdateSettingsRequest`: `HomeHeroMode *string` json `homeHeroMode,omitempty`, `CampStartAt *string` json `campStartAt,omitempty`
- ตรวจ: mode ต้องเป็น `hero`/`countdown` (อื่น = `400 VALIDATION_ERROR` "homeHeroMode must be hero or countdown"); `campStartAt` ผ่าน `parseSettingTime` และต้องหลัง `registrationOpenAt` (`400` "campStartAt must be after registrationOpenAt")
- audit `settings.update`: `homeHeroMode: {old, new}`, `campStartAt: RFC3339` (ข้อมูลสาธารณะ ไม่ใช่ PII)
- `InvalidatePublicCache()` หลังบันทึก (มีอยู่แล้วใน `UpdateSettings`)
- OpenAPI: `backend/docs/openapi.json` และ `backend/internal/docs/openapi.json` ต้อง **byte-identical** (ตอนนี้เหมือนกัน)

### Frontend
- `frontend/src/lib/camp-facts.ts`: `CAMP_START_AT = '2027-02-05T08:00:00+07:00'` (fallback), `HOME_MODE_DEFAULT: HomeMode = 'countdown'`, `export type HomeMode = 'hero' | 'countdown'`
- `localStorage['cc25-home-mode']` = `{"v":1,"mode":"hero|countdown","campStartAt":"<RFC3339>"}` — ไม่ใช่ข้อมูลส่วนบุคคล ใช้เพื่อ paint แรกเท่านั้น; ค่าเสีย/เวอร์ชันอื่น = ไม่ใช้
- `<html data-home-mode="hero|countdown">` ตั้งโดยสคริปต์ก่อน paint ใน `<head>` ของ `HomePage.astro`; ไม่มี JS = ไม่มี attribute → CSS แสดง countdown
- CSS: `html[data-home-mode="hero"] #sec-countdown { display: none }` และ `html:not([data-home-mode="hero"]) #sec-hero { display: none }`
- เมื่อรู้ค่าจริงจาก API: ตั้ง attribute, เขียน localStorage, dispatch `document` event `cc25:home-mode` (`detail: { mode, campStartAt }`); API ล้มเหลว = คงค่าก่อน paint + เป้าหมายที่จำไว้/ค่า build
- ดึง settings ผ่าน shared slot (`lib/public-settings-cache.ts`) เพื่อไม่ยิงซ้ำกับ `main.js`/`SiteNav`
- 3D: `mountHero3D(stage, canvas)` (มีอยู่แล้ว, instance เดียว) mount ใน `#heroStage` หรือ `#countdownStage` ตาม mode ตอนถึงเวลาโหลด (หลัง `load` + idle) และ remount เมื่อได้ `cc25:home-mode` ที่เปลี่ยน mode

## Brief ของ section นับถอยหลัง

**โลก:** Warm Workbench เดิม (DESIGN.md) ไม่มีสี/รัศมี/ฟอนต์/เงาใหม่ ตัวเลขนับเป็น **IBM Plex Mono 700 `tabular-nums`** ขนาดใหญ่ (ห้ามใช้ Space Grotesk กับตัวเลข — ใช้เฉพาะชื่อ Comcamp 25th); ป้าย `วัน ชั่วโมง นาที วินาที` เป็น Plex Sans Thai ไม่มี letter-spacing; ช่องตัวเลขคั่นด้วย hairline ไม่ใช่กล่องซ้อนกล่อง; fern ใช้เป็นจุดไฟ "●" กับปุ่มหลักเท่านั้น

**ลำดับ (desktop ≥ 1024px สองคอลัมน์ สูง 100svh เหมือน Hero, มือถือเรียงลงจอเดียว ตัวนับต้องอยู่ในจอแรกที่ 360×640):**
1. eyebrow `● นับถอยหลังสู่วันเปิดค่าย`
2. ชื่อ `Comcamp 25th` (Space Grotesk, เล็กกว่า Hero ให้ตัวนับเด่นกว่า) — เป็น `<h1>` ของ section
3. ตัวนับ 4 ช่อง (วันรองรับ 3 หลัก)
4. บรรทัดชวนรอ (เปลี่ยนตาม phase)
5. วันที่ + สถานที่: `ศุกร์ 5 ก.พ. 2570 · ลงทะเบียน 08:00 น. · อาคาร 60 ปี แม่โจ้ ชั้น 6` — วัน/เวลาคำนวณจาก `campStartAt` (เวลาไทยเสมอ ไม่ขึ้นกับ timezone ของเครื่อง)
6. ปุ่ม: `ตรวจสอบสถานะใบสมัคร` (fern, `/status`) + `เตรียมตัวก่อนมาค่าย` (รอง, `/guide#checklist`) + [D1] `สมัครค่าย` ตอนยังเปิดรับ
7. ขวา: เวที 3D (โครงเดียวกับ `.hero-stage` + fallback เดิม)

**Phase และข้อความ** (คำนวณจาก `now = Date.now() + serverOffsetMs` เทียบ `campStartAt` ตามปฏิทิน Asia/Bangkok):

| Phase | เงื่อนไข | แทนตัวนับ? | บรรทัดชวนรอ / ข้อความ |
|---|---|---|---|
| `countdown` | ก่อนวันเป้าหมายมากกว่า 1 วันตามปฏิทิน | ไม่ | `เตรียมตัวให้พร้อม แล้วเจอกันที่แม่โจ้` |
| `tomorrow` | วันเป้าหมาย = พรุ่งนี้ | ไม่ | `พรุ่งนี้แล้ว! เช็กของที่ต้องเตรียมให้ครบ` |
| `today` | วันนี้ ก่อนเวลาเป้าหมาย | ไม่ | `วันนี้แล้ว! เจอกัน 08:00 น.` (เวลาจาก `campStartAt`) |
| `arrived` | วันเป้าหมาย เลยเวลาแล้ว | ใช่ (พื้นที่เท่าเดิม) | หัวใหญ่ `แล้วเจอกันที่ค่าย` · รอง `วันนี้วันเปิดค่าย ลงทะเบียนตั้งแต่ 08:00 น. ที่อาคาร 60 ปี แม่โจ้ ชั้น 6 อย่าลืมนำใบขออนุญาตผู้ปกครองตัวจริงมาด้วย` |
| `started` | หลังวันเป้าหมาย | ใช่ | หัวใหญ่ `ComCamp #25 เริ่มแล้ว` · รอง `ขอบคุณน้องๆ ทุกคนที่มาร่วมค่าย ติดตามบรรยากาศได้ที่เพจ Facebook` + ปุ่ม `เพจ Facebook` (`FB_URL`) แทนปุ่มตรวจสถานะ |

**Motion (ตื่นเต้น แต่ enhance-only):** ช่องที่ค่าเปลี่ยนเลื่อนตัวเลขแนวตั้งด้วย `transform` + `clip-path` (วินาทีขยับทุกวินาที); intro ตอนเปิดม่าน `#veil` ครั้งแรก: ตัวเลขวิ่งจาก 0 สู่ค่าจริง (~0.9s) แบบเดียวกับตัวนับ `/status`; จุดไฟ "●" pulse ช้าๆ; ทุกอย่างใน `gsap.matchMedia('(prefers-reduced-motion: no-preference)')` + revert ตอน `astro:before-swap`; reduced motion = เปลี่ยนตัวเลขทันที ไม่มี pulse/intro; CSS ไม่ซ่อนอะไรเอง

**A11y:** ตัวเลขเป็น `aria-hidden`; มีข้อความ `sr-only` ใน `role="timer"` `aria-live="off"` อัปเดตทุกนาที เช่น `เหลืออีก 50 วัน 9 ชั่วโมง 38 นาที ถึงวันเปิดค่าย`; focus ring `blue-600`; ปุ่ม ≥ 44px; `#sec-hero` ที่ถูกซ่อนด้วย `display:none` ออกจาก accessibility tree เอง (ห้ามมี `<h1>` สองตัวที่มองเห็นพร้อมกัน)

**Performance / CLS = 0:** ตัวเลขแรกเติมด้วยสคริปต์ inline แบบ sync ทันทีหลัง markup ของตัวนับ (ใช้ `Date.now()` + เป้าหมายจาก localStorage หรือ `CAMP_START_AT`) จึงไม่เห็น `00` แวบ; ขนาดช่องคงที่ด้วยตัวเลข Mono; ticker จัดให้ตรงขอบวินาที หยุดเมื่อ `document.hidden` และเมื่อ section ไม่อยู่ในจอ; 3D ยัง defer หลัง `load` + idle เหมือนเดิม

**States:** ไม่มี JS (countdown + วันที่ ตัวเลขแสดง `--`) · API ล้ม (คงค่าก่อน paint) · mode ไม่ตรงกับก่อน paint (สลับครั้งเดียว ≤ ~1s, ไม่ animate) · เป้าหมายไกล ≥ 100 วัน (วัน 3 หลักต้องไม่ล้นที่ 360px) · พี่ค่ายตั้งเป้าหมายเป็นอดีต (เข้า `started`)

## Slices (รันขนานกัน; แต่ละ slice เป็นเจ้าของไฟล์ของตัวเองเท่านั้น)

### Slice A — Backend + OpenAPI · `codex-coding-agent`
- ไฟล์: `backend/migrations/000024_home_countdown.{up,down}.sql`, `internal/domain/setting.go`, `internal/repository/postgres/setting_postgres.go` (Get/Update), `internal/repository/memory/memory_repos.go` (ค่าเริ่มต้นตาม migration), `internal/service/setting_service.go` (+ `setting_service_test.go`), `backend/docs/openapi.json` + `backend/internal/docs/openapi.json`
- เทสต์: mode ถูก/ผิด, `campStartAt` ถูก/ผิด/ก่อน `registrationOpenAt`, public response มีทั้งสองฟิลด์, audit details, แก้เฉพาะ mode ไม่แตะ field อื่น
- ผ่าน: `cd backend && go vet ./... && go test ./...` (integration Postgres = SKIPPED ถ้าไม่มี `TEST_DATABASE_DSN`)

### Slice B — Admin UI + types ฝั่ง API client · `deepseek-coding-agent`
- ไฟล์: `frontend/src/components/AdminSettingsPanel.tsx`, `frontend/src/lib/api.ts` (`PublicSettings`, ค่า mock, `AdminSettings`, payload ของ `updateAdminSettings`, mock admin)
- UI: บล็อกใหม่ `หน้าแรก: ส่วนบนสุด` — segmented control 2 ปุ่ม (`Hero เดิม` / `นับถอยหลังวันเปิดค่าย`, `role="radiogroup"`) บันทึกทันทีแบบเดียวกับปุ่มปิดรับฉุกเฉิน (ใช้ `useRef` lock + busy label + ข้อความยืนยันผล) และช่อง `วัน-เวลาเปิดค่าย (เวลาไทย)` `datetime-local` (ปฏิทินของเบราว์เซอร์) + preview `formatBangkokPreview` บันทึกพร้อมฟอร์มตั้งค่าเดิม; ใช้ helper `toBangkokDatetimeInput`/`fromBangkokDatetimeInput` ที่มีอยู่
- ผ่าน: `cd frontend && npx tsc --noEmit`

### Slice C — Section นับถอยหลัง + หน้าแรก · `codex-coding-agent`
- ไฟล์: `frontend/src/lib/camp-facts.ts` (constants ตาม contract), `frontend/src/lib/countdown.ts` + `countdown.test.ts` (pure: แยก ms → วัน/ชม./นาที/วินาที, phase ตามปฏิทิน Bangkok, วันไทย/เวลา จาก RFC3339, parse localStorage), `frontend/src/components/CountdownHero.astro` (markup + script + CSS ของ section), `frontend/src/components/HomePage.astro` (สคริปต์ก่อน paint, render `<CountdownHero />` ข้าง `<HeroSection />`, CSS ซ่อนสลับ, ลิงก์ footer `#sec-hero` → `#main`), `frontend/src/components/HeroSection.astro` (3D loader เลือก stage ตาม mode + remount; ข้าม scramble/SplitText เมื่อ Hero ถูกซ่อน), `frontend/src/lib/public-settings-cache.ts` (เพิ่ม 2 ฟิลด์ใน type)
- ห้ามแตะ: `public/theme/main.js` (state machine/`#cta-*` ต้องทำงานเหมือนเดิมแม้ Hero ถูกซ่อน), `lib/api.ts`
- ผ่าน: `cd frontend && npx tsc --noEmit && node --experimental-strip-types --test src/lib/countdown.test.ts`

### Slice D — เอกสาร (หลังรวม A–C) · `deepseek-coding-agent`
- `deploy/RUNBOOK.md` บล็อก `000024` (สำรอง DB → รัน up → build → ตรวจ → ย้อนกลับ), `AGENTS.md` (§0.2 หน้าแรก/`/admin`/API contract, §3, §6.2, §8 — ไฟล์ gitignored), `backend/README.md` รายการ migration ถ้ามี

## Integration & verification (main agent หลังรวม)
1. `cd backend && go vet ./... && go test ./...`
2. `cd frontend && npx tsc --noEmit && node --experimental-strip-types --test src/lib/*.test.ts && cd .. && npm --prefix frontend run build`
3. รัน backend dev (in-memory) + `astro dev` แล้วตรวจในเบราว์เซอร์: สลับ mode จาก `/admin` → หน้าแรกเปลี่ยนตาม; เปลี่ยนวันที่ → ตัวนับเปลี่ยน; phase ทั้ง 5 (ตั้งเป้าหมายเป็นพรุ่งนี้/วันนี้/อดีต); 360/390/768/1440px; สว่าง/มืด; reduced motion; ไม่มี JS; ไม่มี horizontal overflow; CLS ของ section = 0; 3D mount เพียงตัวเดียว
4. `impeccable detect` บนไฟล์ UI ที่เปลี่ยน (ถ้าสคริปต์รันได้)

## Deploy (เจ้าของโครงการรันเอง ตามบล็อก `000024` ใน RUNBOOK)
สำรอง DB → `git pull` → รัน `000024_home_countdown.up.sql` ด้วย psql → `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build` → ตรวจ `curl -fsS 127.0.0.1:6000/api/settings/public` มี `homeHeroMode` + `campStartAt` → เปิด `/admin` → ตั้งค่า ตรวจ mode/วันที่
ย้อนกลับเร็ว: กด `Hero เดิม` ใน `/admin` (มีผลทันที) · ย้อนเต็ม: build รุ่นก่อน + รัน down

## ความเสี่ยง
- ผู้เข้าชมที่ไม่เคยมาจะเห็นแบบก่อน paint แวบหนึ่งถ้าพี่ค่ายตั้งเป็นอีกแบบ (≤ ~1s) — ลดด้วย localStorage และค่าเริ่มต้นใน migration ให้ตรงกับก่อน paint (D1)
- Deploy backend ก่อนรัน migration = backend ล่ม (select คอลัมน์ที่ยังไม่มี)
- `main.js` mount จาก `#sec-hero` — ต้องอยู่ใน DOM เสมอ ห้ามลบ
- พี่ค่ายใส่วันผิด (พ.ศ./ค.ศ., 12/24 ชม.) — preview แสดงปี ค.ศ. + วันในสัปดาห์ + เวลา 24 ชม. ก่อนบันทึก
