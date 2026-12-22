export const timeStatuses = ['present', 'late', 'early', 'late-early', 'review', 'no-scan', 'leave', 'off', 'off-work', 'not-covered'] as const
export type TimeStatus = typeof timeStatuses[number]
export const timeStatusLabels: Record<TimeStatus, string> = {
  present: 'ตรงเวลา', late: 'มาสาย', early: 'ออกก่อน', 'late-early': 'สายและออกก่อน',
  review: 'ต้องตรวจสอบ', 'no-scan': 'ไม่พบสแกน', leave: 'ลา (อนุมัติแล้ว)',
  off: 'วันหยุด', 'off-work': 'ทำงานวันหยุด', 'not-covered': 'นอกช่วงข้อมูล',
}
export const timeExceptions: readonly TimeStatus[] = ['late', 'early', 'late-early', 'review', 'no-scan']
export const timeShiftLabels = { D: 'D · 07:00–19:00', N: 'N · 19:00–07:00 (+1)', M: 'M · 08:00–17:00', OFF: 'OFF · วันหยุด' } as const
export type TimeShift = keyof typeof timeShiftLabels
export interface TimeAttendanceScope {
  months: string[]
  departments: string[]
  employees: { id: string; department: string }[]
  coverage: { from: string; through: string } | null
}
export interface TimeAttendanceQuery {
  month?: string
  date?: string
  department?: string
  employee?: string
  status?: TimeStatus
  exceptions?: boolean
  limit?: number
  offset?: number
}
export interface TimeAttendanceDay {
  id: string
  department: string
  date: string
  planned: TimeShift | null
  observed: Exclude<TimeShift, 'OFF'> | null
  entry: string | null
  exit: string | null
  scanCount: number
  scans: string[]
  elapsedMinutes: number | null
  lateMinutes: number | null
  earlyMinutes: number | null
  otHours: number | null
  approvedLeave: boolean
  status: TimeStatus
  note: string
}
export interface TimeAttendanceSummary {
  people: number
  scheduled: number
  paired: number
  late: number
  early: number
  exceptions: number
  counts: Record<TimeStatus, number>
}
export interface TimeAttendanceReport {
  month: string
  summary: TimeAttendanceSummary
  daily: { date: string; total: number; summary: TimeAttendanceSummary }[]
  departments: { department: string; total: number; summary: TimeAttendanceSummary }[]
  total: number
  offset: number
  limit: number
  rows: TimeAttendanceDay[]
}
export const timeAttendanceNote = 'เวลาสแกนไม่มีทิศทางเข้า/ออก จับคู่ตามช่วงเวร (เข้า ±1 ชม., ออก ±3 ชม.) รวมสแกนซ้ำภายใน 60 วินาที; ไม่พบสแกนไม่ใช่การยืนยันว่าขาดงาน และเวลารวมยังไม่หักพัก'
