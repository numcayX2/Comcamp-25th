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
    day: 0, t: '09:00', e: '10:30', label: 'อบรมช่วงที่ 1', title: 'ไมโครคอนโทรลเลอร์ และ Digital I/O',
    desc: 'รู้จักไมโครคอนโทรลเลอร์ แล้วจำลองวงจรรับ–ส่งสัญญาณดิจิทัลบน Tinkercad',
    shots: [
      { f: '01a', cap: 'รู้จักไมโครคอนโทรลเลอร์', alt: 'ภาพวาด อาจารย์ชี้ภาพชิปไมโครคอนโทรลเลอร์บนจอโปรเจกเตอร์' },
      { f: '01b', cap: 'จำลองวงจรบนจอ', alt: 'ภาพวาด น้องจำลองวงจรบนคอมพิวเตอร์ หลอด LED บนจอติดสว่าง' },
    ],
  },
  {
    day: 0, t: '10:45', e: '12:00', label: 'อบรมช่วงที่ 2', title: 'อ่านค่าแสงด้วยเซนเซอร์ LDR',
    desc: 'อ่านค่าเซนเซอร์แสงแบบ Analog แล้วเขียนเงื่อนไข If-Else บน Tinkercad',
    shots: [
      { f: '02a', cap: 'บังแสง แล้วดูค่าเปลี่ยน', alt: 'ภาพวาด น้องเอามือบังเซนเซอร์แสง กราฟบนจอลดลง' },
      { f: '02b', cap: 'มืดเมื่อไร ไฟติดเอง', alt: 'ภาพวาด น้องสองคนดีใจที่ไฟในวงจรจำลองติดเมื่อมืด' },
    ],
  },
  {
    day: 0, t: '13:00', e: '14:30', label: 'อบรมช่วงที่ 3', title: 'จากวงจรจำลอง สู่บอร์ดจริง',
    desc: 'อัปโหลดโปรแกรมลงบอร์ด Arduino UNO R3 และต่อวงจรบน Breadboard',
    shots: [
      { f: '03a', cap: 'อัปโหลดโปรแกรมลงบอร์ด', alt: 'ภาพวาด น้องเสียบสาย USB จากคอมพิวเตอร์เข้าบอร์ด Arduino' },
      { f: '03b', cap: 'ต่อวงจรบนเบรดบอร์ด', alt: 'ภาพวาด มือเสียบสายจัมเปอร์ลงเบรดบอร์ดที่มีหลอด LED' },
    ],
  },
  {
    day: 0, t: '14:45', e: '17:30', label: 'อบรมช่วงที่ 4', title: 'วัดระยะ แล้วส่งเสียงเตือน',
    desc: 'ใช้เซนเซอร์อัลตราโซนิก HC-SR04 วัดระยะ ร่วมกับบัซเซอร์ส่งเสียงเตือน',
    shots: [
      { f: '04a', cap: 'วัดระยะด้วยคลื่นเสียง', alt: 'ภาพวาด มือเข้าใกล้เซนเซอร์อัลตราโซนิก มีเส้นคลื่นเสียงสะท้อน' },
      { f: '04b', cap: 'ใกล้เกินไป บัซเซอร์ดัง', alt: 'ภาพวาด บัซเซอร์ส่งเสียง น้องสองคนหัวเราะปิดหู' },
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
    day: 1, t: '08:45', e: '10:30', label: 'อบรมช่วงที่ 1', title: 'ESP8266 โหมด Access Point',
    desc: 'ติดตั้งไดรเวอร์ CH340 / CP2102 แล้วเปิด ESP8266 เป็นจุดปล่อย Wi-Fi พร้อมข้อควรระวังเรื่องไฟเลี้ยง 3.3V',
    shots: [
      { f: '06a', cap: 'ติดตั้งไดรเวอร์', alt: 'ภาพวาด น้องต่อบอร์ด ESP8266 เข้าโน้ตบุ๊ก แถบติดตั้งกำลังเดิน' },
      { f: '06b', cap: 'บอร์ดปล่อย Wi-Fi เอง', alt: 'ภาพวาด บอร์ด ESP8266 ปล่อยสัญญาณ Wi-Fi ให้มือถือเชื่อมต่อ' },
    ],
  },
  {
    day: 1, t: '10:45', e: '12:00', label: 'อบรมช่วงที่ 2', title: 'สั่งงานบอร์ดผ่านหน้าเว็บ',
    desc: 'สร้าง Local Web Server ที่ 192.168.4.1 ควบคุมอุปกรณ์จากมือถือ และกิจกรรม Offline AI Zone',
    shots: [
      { f: '07a', cap: 'กดบนมือถือ ไฟติดบนบอร์ด', alt: 'ภาพวาด น้องกดปุ่มบนมือถือ หลอด LED บนเบรดบอร์ดติด' },
      { f: '07b', cap: 'ลองใช้ AI แบบออฟไลน์', alt: 'ภาพวาด น้อง ๆ ลองคุยกับผู้ช่วย AI บนโน้ตบุ๊ก' },
    ],
  },
  {
    day: 1, t: '13:00', e: '14:30', label: 'โครงงานกลุ่ม', title: 'รับโจทย์ แล้วออกแบบเป็นทีม',
    desc: 'แบ่งกลุ่ม รับโจทย์โครงงาน 4 แทร็ก ระดมสมอง และออกแบบระบบด้วย Project Canvas',
    shots: [
      { f: '08a', cap: 'ระดมสมองในทีม', alt: 'ภาพวาด ทีมสี่คนระดมความคิดกับกระดาษโน้ตบนโต๊ะ' },
      { f: '08b', cap: 'ออกแบบด้วย Project Canvas', alt: 'ภาพวาด ทีมวาดแผนผังระบบบนกระดาษแผ่นใหญ่ พี่ค่ายช่วยแนะนำ' },
    ],
  },
  {
    day: 1, t: '14:45', e: '17:30', label: 'พัฒนาโครงงาน', title: 'ลงมือสร้างโครงงาน',
    desc: 'ต่อวงจรจริง ตรวจความพร้อมก่อนประกอบ แล้วประกอบกล่องฟิวเจอร์บอร์ด มีพี่เลี้ยงให้คำปรึกษา ต่อด้วย Night Lab ประกอบชิ้นงานและทำสไลด์ด้วย Canva',
    shots: [
      { f: '09a', cap: 'ประกอบกล่องฟิวเจอร์บอร์ด', alt: 'ภาพวาด ทีมประกอบอุปกรณ์ลงกล่องฟิวเจอร์บอร์ด' },
      { f: '09b', cap: 'Night Lab ทำสไลด์และเก็บงาน', alt: 'ภาพวาด ช่วงค่ำ น้องทำสไลด์บนโน้ตบุ๊ก เพื่อนทดสอบชิ้นงาน' },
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
    day: 2, t: '08:30', e: '09:30', label: 'ช่วงสุดท้ายของโครงงาน', title: 'Code Freeze',
    desc: 'ปิดรับแก้ไขโค้ด ทดสอบระบบ และซ้อมการนำเสนอ',
    facts: [
      { k: 'ระยะเวลา', n: '60', u: 'นาที' },
      { k: 'ต้องพร้อม', u: 'ชิ้นงานและสไลด์' },
      { k: 'ขึ้นเวที', n: '09:30', u: 'น.' },
    ],
  },
  {
    day: 2, t: '09:30', e: '11:15', label: 'Showcase & Pitching', title: 'นำเสนอผลงานบนเวที',
    desc: 'นำเสนอผลงานโครงงานกลุ่ม รูปแบบ Hackathon',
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