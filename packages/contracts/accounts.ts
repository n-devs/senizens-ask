import type { Role, UserInput } from './auth.ts'

export type AccountOperation = 'create' | 'update' | 'enable' | 'disable' | 'reset_password'

// A model can prepare this draft but only the administrator's form can save it.
export interface AccountDraft {
  operation: AccountOperation
  id?: string
  revision?: string
  user: Omit<UserInput, 'password'>
}

export const accountOperations: Record<AccountOperation, string> = {
  create: 'สร้างบัญชี', update: 'แก้ไขบัญชี', enable: 'เปิดใช้งาน',
  disable: 'ปิดใช้งาน', reset_password: 'ตั้งรหัสผ่านใหม่',
}

export const accountTools = [
  { name: 'account_summary', label: 'สรุปจำนวนบัญชีและสถานะ' },
  { name: 'account_search', label: 'ค้นหาบัญชีตามชื่อผู้ใช้ ตำแหน่ง และสถานะ' },
  { name: 'account_get', label: 'ตรวจสอบรายละเอียดบัญชี' },
  { name: 'account_departments', label: 'ดูรายการแผนกสำหรับกำหนดสิทธิ์' },
  { name: 'account_prepare', label: 'เตรียมรายการสร้าง แก้ไข เปิด–ปิดบัญชี หรือตั้งรหัสผ่านใหม่' },
] as const

export interface AccountSummary {
  total: number
  active: number
  inactive: number
  roles: Record<Role, number>
}
