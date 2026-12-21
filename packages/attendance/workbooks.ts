import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import XLSX from 'xlsx'
import { buildDataset, type AttendanceRows } from './rows.ts'
import { dateText, employeeId } from './model.ts'
import type { Dataset } from './model.ts'
import type { Source } from '../contracts/ask.ts'

function workbook(folder: string, prefix: string, label: string, note: string) {
  const files = readdirSync(folder).filter(
    (name) => name.startsWith(prefix + '_') && name.endsWith('.xlsx'),
  )
  if (files.length !== 1) throw new Error('Expected one ' + prefix + '_*.xlsx workbook')
  const filename = files[0]
  const book = XLSX.read(readFileSync(join(folder, filename)), { type: 'buffer' })
  const sheets = book.SheetNames.map((name) =>
    XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, raw: true, blankrows: false }),
  )
  const source: Source = {
    label,
    filename,
    note,
    count: sheets.reduce((n, rows) => n + rows.length - 1, 0),
  }
  return { sheets, source }
}

function seconds(serial: unknown) {
  if (typeof serial !== 'number' || !Number.isFinite(serial)) throw new Error('Expected Excel timestamp')
  return Math.round((serial - 25569) * 86400)
}

function data(rows: unknown[][], fields: string[]) {
  if (fields.some((name, index) => rows[0]?.[index] !== name))
    throw new Error('Unexpected worksheet columns')
  const values = rows.slice(1)
  if (values.some((row) => fields.some((_, i) => row[i] == null || !String(row[i]).trim())))
    throw new Error('Missing required workbook cell')
  return values
}

export function loadDataset(folder: string): Dataset {
  return buildDataset(readWorkbooks(folder))
}

export function readWorkbooks(folder: string): AttendanceRows {
  const scans = workbook(
    folder,
    '1',
    'สแกนนิ้ว',
    'ใช้เวลาสแกนจริงเพื่อจับคู่เข้า–ออก และตัดการสแกนซ้ำใน 60 วินาที',
  )
  const shiftsBook = workbook(folder, '2', 'ตารางเวร', 'ใช้แผนก กะ และวันหยุดตามตารางเดิมของพนักงาน')
  const leaveBook = workbook(folder, '3', 'ใบลา', 'เทียบช่วงลาที่อนุมัติแล้ว ตัดรายการซ้ำก่อนวิเคราะห์')
  if (scans.sheets.length !== 1 || leaveBook.sheets.length !== 1)
    throw new Error('Expected one worksheet per scan and leave workbook')
  const employees = new Map<string, AttendanceRows['employees'][number]>()
  const roster: AttendanceRows['roster'] = []
  const punches = data(scans.sheets[0], ['รหัส', 'วันเวลาสแกน', 'เครื่อง']).map(([code, time, machine]) => ({
    employee_id: employeeId(code),
    raw_code: String(code),
    scanned_at: new Date(seconds(time) * 1000).toISOString().slice(0, 19),
    machine: String(machine),
  }))
  if (!punches.length) throw new Error('Empty scan workbook')
  const firstMonth = punches.reduce(
    (min, p) => p.scanned_at < min ? p.scanned_at : min, punches[0].scanned_at,
  ).slice(0, 7)
  shiftsBook.sheets.forEach((rows, index) => {
    // In the supplied workbook sheets are chronological, starting with the first scan month.
    const date = new Date(firstMonth + '-01T00:00:00Z')
    date.setUTCMonth(date.getUTCMonth() + index)
    const month = date.toISOString().slice(0, 7)
    for (const [code, name, dept, ...days] of data(rows, ['รหัส', 'ชื่อ', 'แผนก'])) {
      const id = employeeId(code)
      if (!id || !days.length || days.length !== rows[0].length - 3)
        throw new Error('Incomplete roster row')
      const person = employees.get(id) ?? { employee_id: id, full_name: String(name), department: String(dept) }
      if (person.department !== dept || person.full_name !== String(name)) throw new Error('Unexpected employee change')
      for (const [i, shift] of days.entries()) {
        if (shift !== 'D' && shift !== 'N' && shift !== 'M' && shift !== 'OFF')
          throw new Error('Invalid shift')
        const day = String(rows[0][i + 3]).padStart(2, '0')
        roster.push({ employee_id: id, work_date: month + '-' + day, shift })
      }
      employees.set(id, person)
    }
  })
  const requests = data(leaveBook.sheets[0], ['รหัส', 'ประเภท', 'ตั้งแต่', 'ถึง', 'สถานะ'])
    .map(([code, type, from, to, status]) => ({
      employee_id: employeeId(code),
      raw_code: String(code),
      leave_type: String(type),
      starts_on: dateText(seconds(from)),
      ends_on: dateText(seconds(to)),
      status: String(status),
    }))
  return {
    sources: [scans.source, shiftsBook.source, leaveBook.source],
    employees: [...employees.values()],
    roster,
    punches,
    requests,
  }
}
