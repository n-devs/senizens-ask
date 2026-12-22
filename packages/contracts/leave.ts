export const leaveTypes = ['พักร้อน', 'ลากิจ', 'ลาป่วย', 'อื่นๆ'] as const
export type LeaveType = typeof leaveTypes[number]
export const leaveStates = ['pending', 'approved', 'rejected', 'cancelled', 'unknown'] as const
export type LeaveState = typeof leaveStates[number]
export const leaveLabels: Record<LeaveState, string> = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิกแล้ว', unknown: 'ไม่ทราบสถานะ' }
export type LeaveStage = 'manager' | 'hr' | 'complete'
export const leaveStageLabels: Record<LeaveStage, string> = { manager: 'รอหัวหน้าแผนก', hr: 'รอ HR อนุมัติ', complete: 'สิ้นสุด' }
export interface LeaveScope {
  month: string; months: string[]; departments: string[]
  employees: { id: string; department: string }[]
  applicant: string | null; canApprove: boolean
}
export interface LeaveInput { startsOn: string; endsOn: string; type: LeaveType }
export interface LeaveDraft extends LeaveInput { batch: string; employee: string; department: string; days: number }
export interface LeaveRecord {
  id: string; employee: string; department: string; startsOn: string; endsOn: string; type: string
  state: LeaveState; source: 'import' | 'request'; days: number
  stage: LeaveStage; managerAt?: string | null; createdAt?: string; decidedAt?: string | null; decisionNote?: string | null; canDecide: boolean; canCancel: boolean
}
export interface LeaveQuery { month?: string; department?: string; employee?: string; date?: string; state?: LeaveState; stage?: LeaveStage; source?: LeaveRecord['source']; limit?: number; offset?: number }
export interface LeaveSummary { applications: number; approved: number; pending: number; rejected: number; cancelled: number; unknown: number; approvedDays: number; people: number }
export interface LeaveReport {
  month: string; total: number; offset: number; limit: number; summary: LeaveSummary; rows: LeaveRecord[]
  daily: { date: string; people: number; pending: number }[]
  departments: { department: string; summary: LeaveSummary }[]
}
export const leaveNote = 'นับวันปฏิทิน (รวมวันเริ่มและวันสิ้นสุด) ไม่ใช่วันทำงานหรือสิทธิ์วันลาคงเหลือ · คำขอใหม่มีผลเฉพาะ Leave Management ไม่แก้ไข Excel, Roster, OT หรือ Time Attendance'
