import type { Role } from './auth.ts'

export const rosterShifts = ['D', 'N', 'M', 'OFF'] as const
export type RosterShift = typeof rosterShifts[number]
export const rosterShiftLabels: Record<RosterShift, string> = { D: 'กลางวัน 07:00–19:00', N: 'กลางคืน 19:00–07:00 (+1)', M: 'สำนักงาน 08:00–17:00', OFF: 'วันหยุด' }
export const rosterStates = ['pending', 'approved', 'rejected', 'cancelled'] as const
export type RosterState = typeof rosterStates[number]
export const rosterStateLabels: Record<RosterState, string> = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิกแล้ว' }
export const canProposeRoster = (role: Role) => role === 'manager'
export const canApproveRoster = (role: Role) => ['superadmin', 'hr', 'executive'].includes(role)
export interface RosterScope {
  months: string[]
  month: string
  departments: string[]
  employees: { id: string; department: string }[]
  canPropose: boolean
  canApprove: boolean
}
export interface RosterQuery { month?: string; date?: string; department?: string; employee?: string; shift?: RosterShift; conflicts?: boolean; limit?: number; offset?: number }
export interface RosterCell { id: string; department: string; date: string; shift: RosterShift | null; approvedLeave: boolean; changed: boolean; pending: boolean }
export interface RosterSummary { people: number; counts: Record<RosterShift, number>; missing: number; leaveConflicts: number; available: Record<Exclude<RosterShift, 'OFF'>, number> }
export interface RosterReport {
  month: string; total: number; limit: number; offset: number; summary: RosterSummary
  daily: { date: string; summary: RosterSummary }[]
  departments: { department: string; summary: RosterSummary }[]
  rows: RosterCell[]
}
export interface RosterMatrix { month: string; days: string[]; total: number; offset: number; limit: number; employees: { id: string; department: string; cells: RosterCell[] }[] }
export interface RosterInput { employee: string; date: string; shift: RosterShift; expected: RosterShift | null; reason: string }
export interface RosterDraft extends RosterInput { department: string; batch: string }
export interface RosterRequest extends RosterDraft {
  id: string; state: RosterState; createdAt: string; decidedAt: string | null; decisionNote: string | null; mine: boolean; canDecide: boolean; canCancel: boolean
}
export interface RosterQueue { requests: RosterRequest[]; total: number; limit: number; offset: number }
export const rosterNote = 'ตารางเวรที่อนุมัติจะมีผลเฉพาะ Roster Management; Excel ต้นฉบับ, OT และ Time Attendance ไม่เปลี่ยนแปลง · ไม่มีเวรไม่ใช่วันหยุด · จำนวนเวรไม่ใช่เกณฑ์กำลังคนขั้นต่ำ'
