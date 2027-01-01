/**
 * Official 3-day camp schedule (ComCamp #25) — shared single source of truth
 * for the homepage schedule dial (#experience) and /guide.
 */

export interface ScheduleDay {
  dow: string;
  short: string;
  date: string;
  monthShort: string;
  monthFull: string;
  yearBE: string;
}

export interface ScheduleShot {
  f: string;
  cap: string;
  alt: string;
}

export interface ScheduleFact {
  k: string;
  n?: string;
  u?: string;
  todo?: boolean;
}

export interface ScheduleChapter {
  day: number;
  t: string;
  e?: string;
  label: string;
  title: string;
  desc: string;
  /** Illustrations for hands-on sessions; chapters without them show `facts` instead. */
  shots?: readonly ScheduleShot[];
  /** Key facts: `n` is the figure (Mono), `u` the Thai text after it; `todo` marks an unannounced value. */
  facts?: readonly ScheduleFact[];
  night?: boolean;
}

export const SCHEDULE_DAYS: readonly ScheduleDay[] = [
  { dow: 'ศุกร์', short: 'ศ.', date: '5', monthShort: 'ก.พ.', monthFull: 'กุมภาพันธ์', yearBE: '2570' },
  { dow: 'เสาร์', short: 'ส.', date: '6', monthShort: 'ก.พ.', monthFull: 'กุมภาพันธ์', yearBE: '2570' },
  { dow: 'อาทิตย์', short: 'อา.', date: '7', monthShort: 'ก.พ.', monthFull: 'กุมภาพันธ์', yearBE: '2570' },
] as const;

export const SCHEDULE_CHAPTERS: readonly ScheduleChapter[] = [
  {
    day: 0, t: '08:00', e: '09:00', label: 'เริ่มค่าย', title: 'ลงทะเบียน แล้วเปิดค่าย',
    desc: 'ลงทะเบียนหน้าอาคาร 60 ปี แม่โจ้ จากนั้นพิธีเปิดและแนะนำการศึกษาต่อ ณ ห้องปฏิบัติการคอมพิวเตอร์ 3',
    facts: [
      { k: 'ลงทะเบียน', n: '08:00', u: 'น.' },
      { k: 'จุดลงทะเบียน', u: 'หน้าอาคาร 60 ปี แม่\u2060โจ้' },
      { k: 'พิธีเปิด', n: '08:45', u: 'น.' },
    ],
  },
  {
    day: 0, t: '09:00', e: '11:00', label: 'อบรมช่วงที่ 1', title: 'รู้จักไมโครคอนโทรลเลอร์ และจำลองวงจร',
    desc: 'ปูพื้นฐานไมโครคอนโทรลเลอร์ แล้วลองต่อวงจรจำลองพร้อมเขียนโค้ดบน Tinkercad คนละเครื่อง',
    shots: [
      { f: '01a', cap: 'รู้จักไมโครคอนโทรลเลอร์', alt: 'ภาพวาด อาจารย์ชี้ภาพชิปไมโครคอนโทรลเลอร์บนจอโปรเจกเตอร์' },
      { f: '01b', cap: 'จำลองวงจรบนจอ', alt: 'ภาพวาด น้องจำลองวงจรบนคอมพิวเตอร์ หลอด LED บนจอติดสว่าง' },
    ],
  },
  {
    day: 0, t: '11:00', e: '12:00', label: 'อบรมช่วงที่ 2', title: 'จากวงจรจำลอง สู่บอร์ดจริง',
    desc: 'ย้ายมาลองบอร์ดจริง อัปโหลดโค้ดลง Arduino UNO R3 และต่อวงจรบน Breadboard อย่างปลอดภัย',
    shots: [
      { f: '03a', cap: 'อัปโหลดโปรแกรมลงบอร์ด', alt: 'ภาพวาด น้องเสียบสาย USB จากคอมพิวเตอร์เข้าบอร์ด Arduino' },
      { f: '03b', cap: 'ต่อวงจรบนเบรดบอร์ด', alt: 'ภาพวาด มือเสียบสายจัมเปอร์ลงเบรดบอร์ดที่มีหลอด LED' },
    ],
  },
  {
    day: 0, t: '13:15', e: '15:00', label: 'อบรมช่วงที่ 3', title: 'อ่านค่าเซนเซอร์ และสั่งงานอัตโนมัติ',
    desc: 'อ่านค่าจากเซนเซอร์ผ่าน Serial Monitor แล้วเขียนเงื่อนไขให้บอร์ดสั่งงานอุปกรณ์เอง',
    shots: [
      { f: '02a', cap: 'อ่านค่าเซนเซอร์ผ่านกราฟ', alt: 'ภาพวาด น้องสองคนดูกราฟค่าเซนเซอร์บนหน้าจอคอมพิวเตอร์' },
      { f: '02b', cap: 'เงื่อนไขตรงเมื่อไร บอร์ดทำงานเอง', alt: 'ภาพวาด น้องสองคนดีใจเมื่อเงื่อนไขในวงจรทำงานตามที่ตั้งไว้' },
    ],
  },
  {
    day: 0, t: '15:15', e: '17:00', label: 'อบรมช่วงที่ 4', title: 'เซนเซอร์ตรวจจับ และระบบแจ้งเตือน',
    desc: 'ต่อเซนเซอร์ตรวจจับ ดูกราฟสัญญาณจริง ตัดค่าผิดพลาดออก แล้วสั่งแจ้งเตือนด้วยเสียงและไฟ',
    facts: [
      { k: 'ระยะเวลา', n: '105', u: 'นาที' },
      { k: 'รูปแบบ', u: 'ต่อบอร์ดจริงคนละชุด' },
      { k: 'จุดเน้น', u: 'กรองสัญญาณและแจ้งเตือน' },
    ],
  },
  {
    day: 0, t: '18:30', e: '20:30', label: 'ค่ำคืนแรก', title: 'สันทนาการและกลุ่มสัมพันธ์',
    desc: 'หลังอาหารเย็น ทำกิจกรรมร่วมกับเพื่อนและพี่ค่าย แล้วกลับเข้าที่พักเวลา 20:30 น.',
    night: true,
    facts: [
      { k: 'ระยะเวลา', n: '2', u: 'ชั่วโมง' },
      { k: 'ก่อนเริ่ม', u: 'อาหารเย็น' },
      { k: 'เข้าที่พัก', n: '20:30', u: 'น.' },
    ],
  },
  {
    day: 1, t: '08:45', e: '10:15', label: 'อบรมช่วงที่ 1', title: 'เริ่มต้น ESP8266 และโหมด Wi-Fi',
    desc: 'ทำความรู้จักบอร์ด NodeMCU ESP8266 เช็กข้อควรระวังเรื่องไฟ 3.3V แล้วเปิดโหมด Wi-Fi รับส่งข้อมูลเบื้องต้น',
    shots: [
      { f: '06a', cap: 'ติดตั้งไดรเวอร์', alt: 'ภาพวาด น้องต่อบอร์ด ESP8266 เข้าโน้ตบุ๊ก แถบติดตั้งกำลังเดิน' },
      { f: '06b', cap: 'บอร์ดปล่อย Wi-Fi เอง', alt: 'ภาพวาด บอร์ด ESP8266 ปล่อยสัญญาณ Wi-Fi ให้มือถือเชื่อมต่อ' },
    ],
  },
  {
    day: 1, t: '10:25', e: '11:45', label: 'อบรมช่วงที่ 2', title: 'สั่งงานผ่านหน้าเว็บ และอัปเดตไร้สาย',
    desc: 'ทำหน้าเว็บสั่งงานบอร์ดจากมือถือ ตั้งเงื่อนไขให้ทำงานเอง และลองอัปเดตโค้ดแบบไร้สายผ่าน Wi-Fi',
    facts: [
      { k: 'ควบคุม', u: 'ผ่านหน้าเว็บมือถือ' },
      { k: 'ทำงานเอง', u: 'ตั้งเงื่อนไขบนบอร์ด' },
      { k: 'อัปเดตโค้ด', u: 'ไร้สายผ่าน Wi-Fi' },
    ],
  },
  {
    day: 1, t: '13:15', e: '13:45', label: 'โครงงานกลุ่ม', title: 'รวมทีม ระดมไอ\u2060เดีย และวางแผน',
    desc: 'แบ่งทีมคิดโจทย์จากปัญหาใกล้ตัว ลองใช้ AI ช่วยร่างและเช็กโค้ด แล้วปรึกษาแผนงานกับพี่เลี้ยง',
    shots: [
      { f: '08a', cap: 'ระดมไอเดียในทีม', alt: 'ภาพวาด ทีมสี่คนระดมความคิดกับกระดาษโน้ตบนโต๊ะ' },
      { f: '07b', cap: 'ใช้ AI ช่วยคิดและเช็กโค้ด', alt: 'ภาพวาด น้อง ๆ ดูตัวอย่างการใช้ AI ช่วยคิดและเช็กโค้ดบนโน้ตบุ๊ก' },
    ],
  },
  {
    day: 1, t: '13:45', e: '17:00', label: 'พัฒนาโครงงาน', title: 'ลงมือสร้างต้นแบบ และซ้อมนำเสนอ',
    desc: 'ต่อวงจรจริง ประกอบชิ้นงานต้นแบบให้พี่ค่ายตรวจเช็กความปลอดภัยและการทำงาน แล้วซ้อมนำเสนอ',
    shots: [
      { f: '09a', cap: 'ประกอบชิ้นงานต้นแบบ', alt: 'ภาพวาด ทีมช่วยกันประกอบชิ้นงานต้นแบบบนโต๊ะ' },
      { f: '09b', cap: 'ทดสอบระบบและซ้อมนำเสนอ', alt: 'ภาพวาด น้องเตรียมสไลด์บนโน้ตบุ๊กและเพื่อนกำลังเช็กชิ้นงานต้นแบบ' },
    ],
  },
  {
    day: 1, t: '18:30', e: '20:30', label: 'ค่ำคืนที่สอง', title: 'สานสัมพันธ์พี่น้องค่าย',
    desc: 'กิจกรรมช่วงค่ำร่วมกับพี่ค่าย แล้วกลับเข้าที่พักเวลา 20:30 น.',
    night: true,
    facts: [
      { k: 'ระยะเวลา', n: '2', u: 'ชั่วโมง' },
      { k: 'ก่อนเริ่ม', u: 'อาหารเย็น' },
      { k: 'เข้าที่พัก', n: '20:30', u: 'น.' },
    ],
  },
  {
    day: 2, t: '08:30', e: '09:30', label: 'ก่อนขึ้นเวที', title: 'เตรียมความพร้อมก่อนขึ้นเวที',
    desc: 'เช็กความเรียบร้อยของชิ้นงาน ทดสอบระบบรอบสุดท้าย แล้วซ้อมคิวก่อนขึ้นเวที',
    facts: [
      { k: 'ระยะเวลา', n: '60', u: 'นาที' },
      { k: 'เตรียมให้พร้อม', u: 'ชิ้นงานและสไลด์' },
      { k: 'ขึ้นเวที', n: '09:30', u: 'น.' },
    ],
  },
  {
    day: 2, t: '09:30', e: '11:15', label: 'Showcase & Pitching', title: 'นำเสนอผลงานบนเวที',
    desc: 'แต่ละทีมขึ้นเวทีสาธิตชิ้นงานจริงและตอบคำถามกรรมการ',
    shots: [
      { f: '12a', cap: 'สาธิตผลงานสด', alt: 'ภาพวาด ทีมสาธิตชิ้นงานบนเวทีพร้อมไมค์' },
      { f: '12b', cap: 'ตอบคำถามกรรมการ', alt: 'ภาพวาด กรรมการถามคำถาม น้องถือไมค์ตอบอย่างมั่นใจ' },
    ],
  },
  {
    day: 2, t: '11:15', e: '12:00', label: 'ปิดโครงการ', title: 'ประกาศผล และรับเกียรติบัตร',
    desc: 'ประกาศผลและมอบรางวัลโครงงานดีเด่น มอบเกียรติบัตร พิธีปิด และถ่ายรูปหมู่',
    facts: [
      { k: 'ระยะเวลา', n: '45', u: 'นาที' },
      { k: 'ทุกคนได้รับ', u: 'เกียรติบัตร' },
      { k: 'ปิดท้าย', u: 'ถ่ายรูปหมู่' },
    ],
  },
  {
    day: 2, t: '12:00', e: '13:00', label: 'กลับบ้าน', title: 'อาหารกลางวัน แล้วเดินทางกลับ',
    desc: 'รับประทานอาหารกลางวันร่วมกัน แล้วเดินทางกลับโดยสวัสดิภาพ',
    facts: [
      { k: 'อาหารกลางวัน', n: '12:00', u: 'น.' },
      { k: 'เดินทางกลับ', n: '13:00', u: 'น.' },
      // TODO(content): รอประกาศอย่างเป็นทางการ
      { k: 'จุดรับกลับ', u: 'รอประกาศอย่างเป็นทางการ', todo: true },
    ],
  },
] as const;

export function formatChapterRange(c: Pick<ScheduleChapter, 't' | 'e'>): string {
  return c.e ? `${c.t}–${c.e}` : c.t;
}

export const SCHEDULE_FIRST_CHAPTER_BY_DAY: readonly number[] = SCHEDULE_DAYS.map((_, di) =>
  SCHEDULE_CHAPTERS.findIndex((c) => c.day === di),
);

const firstChapter = SCHEDULE_CHAPTERS[0];
const lastChapter = SCHEDULE_CHAPTERS[SCHEDULE_CHAPTERS.length - 1];
const firstDay = SCHEDULE_DAYS[firstChapter.day];
const lastDay = SCHEDULE_DAYS[lastChapter.day];

export const CAMP_SCHEDULE_SUMMARY = {
  dateRangeNum: `${firstDay.date}–${lastDay.date}`,
  monthShort: firstDay.monthShort,
  monthFull: firstDay.monthFull,
  yearBE: firstDay.yearBE,
  daysCount: SCHEDULE_DAYS.length,
  nightsCount: SCHEDULE_DAYS.length - 1,
  arrival: {
    day: firstDay,
    time: firstChapter.t,
  },
  departure: {
    day: lastDay,
    timeRange: formatChapterRange(lastChapter),
    endTime: lastChapter.e ?? lastChapter.t,
  },
} as const;