import { createHash } from 'node:crypto'
import type { Dataset } from '../../../../packages/attendance/model.ts'
import type { Context } from '../../../../packages/contracts/ask.ts'
import { fullData, isAdministrator, roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { agentTemplates } from '../../../../packages/contracts/agents.ts'

export interface Account {
  _id: string
  username: string
  name: string
  email?: string
  role: UserProfile['role']
  department?: string
  employee?: string
  active: boolean
  revision: string
  passwordHash: string
}

export function profile(account: Account): UserProfile {
  const { _id: id, username, name, role, active, revision } = account
  const department = account.department ?? undefined
  const employee = account.employee ?? undefined
  const scope = fullData(role) ? 'ทุกแผนก' : role === 'superadmin' ? 'ตั้งค่าระบบและจัดการผู้ดูแล' : isAdministrator(role) ? 'จัดการระบบและบัญชี' : role === 'manager' ? 'แผนก ' + department : 'ข้อมูลพนักงาน ' + employee
  return { id, username, name, email: account.email ?? undefined, role, department, employee, active, revision,
    agent: { id: 'agent-' + id, name: 'ผู้ช่วยของ ' + name, scope, template: agentTemplates[role].label } }
}

// Revision changes revoke sessions and make all memory from an earlier permission set inaccessible.
export function agentOwner(user: UserProfile, scoped?: Dataset) {
  return createHash('sha256').update(JSON.stringify([user.id, user.revision, user.role, user.department, user.employee,
    !fullData(user.role) && scoped ? [...scoped.employees.keys()].sort() : null])).digest('hex')
}

// The personal agent for a prompt: user-specific identity on top of the role baseline.
// ask/routes overrides persona/instructions/focus with the live Base Agent
// from the Agent System registry when that service is available.
export function agentContext(user: UserProfile, systemAttendance = false) {
  const template = agentTemplates[user.role]
  return {
    name: user.agent.name, role: roleLabels[user.role], scope: systemAttendance && isAdministrator(user.role) ? 'อ่านข้อมูลลงเวลาและ OT ตามสิทธิ์ Plugin' : user.agent.scope,
    persona: template.persona, instructions: template.instructions, focus: template.focus,
  }
}
export type AgentContext = ReturnType<typeof agentContext>

export function scopedDataset(db: Dataset, user: UserProfile, systemAttendance = false): Dataset {
  if (fullData(user.role) || systemAttendance && isAdministrator(user.role)) return db
  const employees = new Map([...db.employees].filter(([id, employee]) =>
    user.role === 'manager' ? employee.department === user.department : user.role === 'employee' && id === user.employee && employee.department === user.department))
  const departments = [...new Set([...employees.values()].map((employee) => employee.department))]
  return {
    employees, records: db.records.filter((row) => employees.has(row.id) && departments.includes(row.department)),
    leaves: db.leaves.filter((row) => employees.has(row.id)),
    catalog: { months: db.catalog.months, departments, sources: [], issues: [] },
  }
}

export function scopedContext(context: Context, user: UserProfile, systemAttendance = false): Context {
  if (fullData(user.role) || systemAttendance && isAdministrator(user.role)) return context
  return { ...context, department: user.department, employee: user.role === 'manager' ? context.employee : user.employee }
}

export function forbiddenQuestion(question: string, context: Context, db: Dataset, scoped: Dataset, user: UserProfile, systemAttendance = false) {
  if (fullData(user.role) || systemAttendance && isAdministrator(user.role)) return false
  if (context.department !== undefined && context.department !== user.department) return true
  if (context.employee !== undefined && !scoped.employees.has(context.employee)) return true
  const normal = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[.\s]/g, '')
  const text = normal(question)
  if (db.catalog.departments.some(name => !scoped.catalog.departments.includes(name) && text.includes(normal(name)))) return true
  const ids = question.normalize('NFKC').match(/\bt\s*\d{3,}/gi) ?? []
  return ids.some(id => !scoped.employees.has(id.replace(/\s/g, '').toUpperCase()))
}

// Plugin access may be delegated, but account data still follows the role scope.
export function visibleAccounts(users: UserProfile[], requester: UserProfile) {
  return users.filter(user => user.id === requester.id || user.role !== 'superadmin' && (
    isAdministrator(requester.role) || fullData(requester.role) && user.role !== 'admin' ||
    requester.role === 'manager' && user.department === requester.department &&
    !!requester.department && !isAdministrator(user.role)
  ))
}
