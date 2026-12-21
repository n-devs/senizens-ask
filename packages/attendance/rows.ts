import type { Source } from '../contracts/ask.ts'
import type { Dataset, Employee, Leave, Shift } from './model.ts'
import { calculate } from './calculate.ts'

export interface AttendanceRows {
  sources: Source[]
  employees: { employee_id: string; full_name: string; department: string }[]
  roster: { employee_id: string; work_date: string; shift: Shift | 'OFF' }[]
  punches: { employee_id: string; raw_code: string; scanned_at: string; machine: string }[]
  requests: {
    employee_id: string
    raw_code: string
    leave_type: string
    starts_on: string
    ends_on: string
    status: string
  }[]
}

export function buildDataset(rows: AttendanceRows): Dataset {
  if (!rows.employees.length || !rows.roster.length || !rows.punches.length)
    throw new Error('Incomplete attendance dataset')
  const months = new Set<string>()
  const employees = new Map<string, Employee>()
  for (const person of rows.employees) {
    employees.set(person.employee_id, { department: person.department, roster: new Map(), punches: [] })
  }
  for (const { employee_id, work_date, shift } of rows.roster) {
    const employee = employees.get(employee_id)
    if (!employee || employee.roster.has(work_date)) throw new Error('Invalid or duplicate roster entry')
    employee.roster.set(work_date, shift)
    months.add(work_date.slice(0, 7))
  }
  let unknown = 0
  for (const punch of rows.punches) {
    const employee = employees.get(punch.employee_id)
    // The workbook uses wall-clock timestamps. Avoid conversions to the server's local timezone.
    if (employee) employee.punches.push(Date.parse(punch.scanned_at + 'Z') / 1000)
    else unknown++
  }
  const approved = new Map<string, Leave>()
  for (const { employee_id: id, starts_on: start, ends_on: end, status } of rows.requests) {
    if (start > end) throw new Error('Invalid leave dates')
    if (status === 'อนุมัติ') approved.set([id, start, end].join('/'), { id, start, end })
  }
  const leaves = [...approved.values()]
  const { records, flags } = calculate(employees, leaves)
  return {
    records,
    leaves,
    employees,
    catalog: {
      months: [...months].sort(),
      departments: [...new Set(rows.employees.map((e) => e.department))],
      sources: rows.sources,
      issues: [
        'ตัดสแกนซ้ำ ' + flags.duplicates + ' ครั้ง และสแกนที่ไม่มีรหัสในตารางเวร ' + unknown + ' ครั้ง',
        'ไม่นับสแกนที่จับคู่ไม่ได้ ' +
          flags.unmatched +
          ' ครั้ง กะไม่ตรงตาราง ' +
          flags.roster +
          ' เวร และเวรตรงวันลา ' +
          flags.leave +
          ' เวร',
        'ใบลาที่อนุมัติและไม่ซ้ำ ' + leaves.length + ' รายการ',
      ],
    },
  }
}
