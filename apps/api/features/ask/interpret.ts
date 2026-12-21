import type { AskRequest, Context } from '../../../../packages/contracts/ask.ts'
import { monthLabel } from '../../../../packages/contracts/ask.ts'
import { employeeId } from '../../../../packages/attendance/model.ts'
import type { Dataset } from '../../../../packages/attendance/model.ts'

const monthNames = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
]
const normalize = (text: string) => text.toLowerCase().replace(/[.\s]/g, '')

export function interpret(db: Dataset, { question, context }: AskRequest) {
  const text = normalize(question)
  const { months, departments } = db.catalog
  const mentions = monthNames.flatMap((name, index) => {
    const suffix = String(index + 1).padStart(2, '0')
    const short = normalize(monthLabel('2000-' + suffix))
    const matches =
      text.includes(name) ||
      new RegExp('(?:^|[^ก-๙]|เดือน)' + short + '(?![ก-๙])').test(question) ||
      question.replace(/\s/g, '').includes(monthLabel('2000-' + suffix)) ||
      new RegExp('เดือน0?' + (index + 1) + '(?!\\d)').test(text)
    return matches ? [months.find((m) => m.endsWith('-' + suffix))] : []
  })
  const year = question.match(/(?:20|25)\d\d/)?.[0]
  if (
    mentions.includes(undefined) ||
    (year &&
      !months.some((m) => [Number(m.slice(0, 4)), Number(m.slice(0, 4)) + 543].includes(Number(year))))
  ) {
    return { error: 'ยังไม่มีข้อมูลเดือนหรือปีที่ถาม' }
  }
  const month = mentions.at(-1) ?? context.month
  const department =
    departments.find((name) => text.includes(name)) ??
    (text.includes('ผู้ช่วย') ? departments.find((name) => name.startsWith('ผู้ช่วย')) : undefined)
  const id = question.match(/\bt\s*\d{3,}/i)?.[0]
  const employee = id ? employeeId(id) : undefined
  const person = employee ? db.employees.get(employee) : undefined
  if (employee && !person) return { error: 'ไม่พบรหัสนี้ในตารางเวร' }
  if (department && person && department !== person.department) return { error: 'รหัสกับแผนกไม่ตรงกัน' }
  if (/\d(?:-|–|ถึง)\d/.test(text)) return { error: 'เลือกถามทีละวัน หรือดูสรุปรายเดือนได้ครับ' }
  const date = text.match(/วันที่(\d{1,2})(?!\d)|(?<!\d)(\d{1,2})(?=ตค|พย(?!า)|ตุลาคม|พฤศจิกายน)/)
  const day = date ? Number(date[1] ?? date[2]) : undefined
  if (
    day !== undefined &&
    (day < 1 ||
      day > 31 ||
      new Date(Date.parse(month + '-01') + (day - 1) * 86400000).toISOString().slice(0, 7) !== month)
  ) {
    return { error: 'วันที่นี้ไม่มีในเดือนที่เลือก' }
  }
  const all = /ทุกแผนก|ทั้งหมด|ภาพรวม|ทั้งศูนย์|ทั้งบริษัท|รวมทุก|ทุกฝ่าย|รายแผนก|แยกแผนก/.test(text)
  const shift = /กะดึก|เวรดึก|กลางคืน|กะคืน|กะn/.test(text)
    ? 'N'
    : /กะเช้า|เวรเช้า|กลางวัน|กะd/.test(text)
      ? 'D'
      : /กะm/.test(text)
        ? 'M'
        : undefined
  const rank = /แผนก(ไหน|ใด|อะไร)|ฝ่ายไหน|ผิดปกติ/.test(text) && !department && !employee
  const people = /ใคร|คนไหน|รายคน|พนักงานคน|รายชื่อ/.test(text)
  const days = /วันไหน|รายวัน|วันใด|แยกวัน/.test(text)
  const whole = all || rank
  const scope: Context = {
    month,
    shift: shift ?? (whole || /ทุกกะ|รวมกะ/.test(text) ? undefined : context.shift),
    department: person?.department ?? department ?? (whole ? undefined : context.department),
    employee: employee ?? (whole || department || people ? undefined : context.employee),
    day: day ?? (whole || department || employee || days || mentions.length ? undefined : context.day),
  }
  const percent = question.match(/(-?\d+(?:[.,]\d+)?)\s*%/)
  const target = percent ? Number(percent[1].replace(',', '.')) : undefined
  if (target !== undefined && (target < 1 || target > 100))
    return { error: 'กรุณาระบุเป้าหมายลด OT ระหว่าง 1 ถึง 100%' }

  // Specific intents take precedence over general words such as "OT".
  if (/วิธีคิด|สูตร|คำนวณยังไง|คิด.*(อย่างไร|ยังไง)|กติกา/.test(text))
    return { intent: 'method', scope } as const
  if (/เงิน|บาท|ค่าแรง|ค่าจ้าง|งบประมาณ|ทำนาย|คาดการณ์/.test(text))
    return { error: 'ข้อมูลชุดนี้มีชั่วโมงทำงานและวันลา ยังไม่มีข้อมูลสำหรับคำถามนี้' }
  if (target !== undefined && text.includes('ลด')) return { intent: 'target', scope, target } as const
  if (days) return { intent: 'days', scope } as const
  if (/วันหยุด|แทนเวร|เวรแทน|หลักฐาน|off/.test(text)) return { intent: 'cover', scope } as const
  if (/ใบลา|การลา|วันลา|ลาป่วย|ลางาน|คนลา|ใครลา/.test(text)) return { intent: 'leave', scope } as const
  if (people) return { intent: 'people', scope } as const
  if (rank) return { intent: 'rank', scope } as const
  if (!scope.department && (all || /เปรียบเทียบ|เทียบ/.test(text)))
    return { intent: 'compare', scope } as const
  if (
    department ||
    employee ||
    day ||
    shift ||
    mentions.length ||
    /ot|โอที|ล่วงเวลา|สาเหตุ|เพราะ|ทำไม|แนวทาง|แก้|ลด|แนะนำ|ยังไง|ทำอย่างไร|เทียบ|สรุป|กี่ชั่วโมง|ทุกกะ/.test(
      text,
    )
  )
    return { intent: 'summary', scope } as const
  return { error: 'ลองเจาะจงคำถามเกี่ยวกับ OT อีกนิดครับ', clarify: true }
}
