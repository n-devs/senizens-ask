import { dateText, onLeave, shifts, type Dataset, type Employee, type RecordOT, type Shift } from './model.ts'
import { timeExceptions, timeStatuses, type TimeAttendanceDay, type TimeAttendanceSummary, type TimeShift, type TimeStatus } from '../contracts/time-attendance.ts'

const hour = 3600
const day = 86400
const wallTime = (time: number) => new Date(time * 1000).toISOString().slice(0, 19)
const midnight = (date: string) => Date.parse(date + 'T00:00:00Z') / 1000
export interface ScanCoverage { first: number; last: number }

export function scanCoverage(db: Dataset): ScanCoverage | null {
  let first = Infinity, last = -Infinity
  for (const person of db.employees.values()) for (const scan of person.punches) {
    if (Number.isFinite(scan)) { first = Math.min(first, scan); last = Math.max(last, scan) }
  }
  return first === Infinity ? null : { first, last }
}

interface DaySlots {
  date: string
  planned: TimeShift | null
  observed: Shift | null
  leave: boolean
  entry: number[]
  exit: number[]
  extra: number[]
  record?: RecordOT
}

function employeeDays(id: string, employee: Employee, db: Dataset, records: RecordOT[], coverage: ScanCoverage | null): TimeAttendanceDay[] {
  const slots = new Map<string, DaySlots>()
  const recordByDate = new Map<string, RecordOT[]>()
  for (const record of records) recordByDate.set(record.date, [...(recordByDate.get(record.date) ?? []), record])
  const leaves = db.leaves.filter(leave => leave.id === id)
  function slot(date: string) {
    let item = slots.get(date)
    if (!item) {
      const planned = employee.roster.get(date) ?? null
      const verified = recordByDate.get(date) ?? []
      const record = verified.length === 1 ? verified[0] : undefined
      const observed = planned === 'OFF' ? record?.cover ? record.shift : null : planned
      item = { date, planned, observed, leave: leaves.some(leave => onLeave(leave, date)), entry: [], exit: [], extra: [], record }
      slots.set(date, item)
    }
    return item
  }
  for (const date of employee.roster.keys()) slot(date)
  // Each de-duplicated physical scan belongs to at most one shift boundary.
  // Match against the current date and the previous date (overnight shifts).
  let previous = -Infinity
  for (const scan of employee.punches.filter(Number.isFinite).toSorted((a, b) => a - b)) {
    if (scan - previous <= 60) continue
    previous = scan
    const date = dateText(scan)
    const candidates: { target: DaySlots; kind: 'entry' | 'exit'; delta: number }[] = []
    for (const candidate of [date, dateText(scan - day)]) {
      const target = slots.get(candidate)
      if (!target?.observed) continue
      const [start, end] = shifts[target.observed]
      const startDelta = Math.abs(scan - midnight(candidate) - start * hour)
      const endDelta = Math.abs(scan - midnight(candidate) - end * hour)
      if (startDelta <= hour) candidates.push({ target, kind: 'entry', delta: startDelta })
      if (endDelta <= 3 * hour) candidates.push({ target, kind: 'exit', delta: endDelta })
    }
    candidates.sort((a, b) => a.delta - b.delta)
    const chosen = candidates[0]
    if (chosen && chosen.delta !== candidates[1]?.delta) chosen.target[chosen.kind].push(scan)
    else slot(date).extra.push(scan)
  }

  return [...slots.values()].map(item => {
    const all = [...item.entry, ...item.exit, ...item.extra].sort((a, b) => a - b)
    const start = item.entry.length === 1 ? item.entry[0] : undefined
    const end = item.exit.length === 1 ? item.exit[0] : undefined
    const pair = start !== undefined && end !== undefined && start < end && !item.extra.length
    const expected = item.observed ? shifts[item.observed] : undefined
    const covered = !!coverage && !!expected && midnight(item.date) + expected[0] * hour >= coverage.first &&
      midnight(item.date) + expected[1] * hour <= coverage.last
    const working = !!item.planned && item.planned !== 'OFF'
    let status: TimeStatus, note = ''
    let lateMinutes: number | null = null, earlyMinutes: number | null = null
    if (item.leave) {
      status = all.length ? 'review' : 'leave'
      if (all.length) note = 'มีสแกนในวันที่ลาอนุมัติแล้ว'
    } else if (item.planned === 'OFF') {
      status = !all.length ? 'off' : pair && item.record?.cover ? 'off-work' : 'review'
      if (status === 'review') note = 'พบสแกนวันหยุด แต่ยังยืนยันคู่เข้า–ออกไม่ได้'
    } else if (!working) {
      status = 'review'; note = 'พบสแกนที่ไม่มีตารางเวรรองรับ'
    } else if (pair && expected) {
      lateMinutes = Math.max(0, Math.ceil((start - midnight(item.date) - expected[0] * hour) / 60))
      earlyMinutes = Math.max(0, Math.ceil((midnight(item.date) + expected[1] * hour - end) / 60))
      status = lateMinutes && earlyMinutes ? 'late-early' : lateMinutes ? 'late' : earlyMinutes ? 'early' : 'present'
    } else if (!all.length) {
      status = covered ? 'no-scan' : 'not-covered'
      note = covered ? 'ไม่พบสแกนในช่วงเวร ยังไม่ยืนยันการขาดงาน' : 'ช่วงเวรอยู่นอกขอบเขตข้อมูลสแกนที่นำเข้า'
    } else {
      status = 'review'
      note = item.extra.length ? 'มีสแกนนอกช่วงเวลาหรือระบุทิศทางไม่ได้' : 'สแกนเข้า–ออกไม่ครบ หรือมีหลายรายการในช่วงเดียวกัน'
    }
    // OT belongs to the existing verified OT calculation, never extrapolated
    // from a suspected missing punch or an unapproved roster mismatch.
    const verified = pair && item.record && wallTime(start).slice(11, 16) === item.record.start &&
      wallTime(end).slice(11, 16) + (dateText(end) !== item.date ? ' +1' : '') === item.record.end
    return {
      id, department: employee.department, date: item.date, planned: item.planned, observed: item.observed,
      entry: start === undefined ? null : wallTime(start), exit: end === undefined ? null : wallTime(end), scans: all.slice(0, 50).map(wallTime),
      scanCount: all.length, elapsedMinutes: pair ? Math.floor((end - start) / 60) : null,
      lateMinutes, earlyMinutes, otHours: verified ? item.record!.hours : null, approvedLeave: item.leave, status, note,
    }
  })
}

// Source batches are immutable. Scope filtering happens before any API/tool
// result is returned, and no employee names or raw badge/device IDs are carried.
export function reportDays(db: Dataset, month: string, coverage: ScanCoverage | null): TimeAttendanceDay[] {
  const records = new Map<string, RecordOT[]>()
  for (const record of db.records) {
    if (!records.has(record.id)) records.set(record.id, [])
    records.get(record.id)!.push(record)
  }
  return [...db.employees].flatMap(([id, employee]) => employeeDays(id, employee, db, records.get(id) ?? [], coverage))
    .filter(row => row.date.startsWith(month + '-')).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
}

export function timeSummary(rows: TimeAttendanceDay[]): TimeAttendanceSummary {
  const counts = Object.fromEntries(timeStatuses.map(status => [status, 0])) as TimeAttendanceSummary['counts']
  for (const row of rows) counts[row.status]++
  return {
    people: new Set(rows.map(row => row.id)).size,
    scheduled: rows.filter(row => row.planned && row.planned !== 'OFF' && !row.approvedLeave).length,
    paired: counts.present + counts.late + counts.early + counts['late-early'] + counts['off-work'],
    late: counts.late + counts['late-early'], early: counts.early + counts['late-early'],
    exceptions: timeExceptions.reduce((sum, status) => sum + counts[status], 0), counts,
  }
}
