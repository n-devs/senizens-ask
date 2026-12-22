import type { Dataset } from '../../../../packages/attendance/model.ts'
import { isRole, isAdministrator, roles as allRoles, roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { accountOperations, type AccountDraft, type AccountOperation } from '../../../../packages/contracts/accounts.ts'
import type { ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import type { KnowledgeHit } from '../../../../packages/contracts/knowledge.ts'
import type { RosterDraft } from '../../../../packages/contracts/roster.ts'
import type { LeaveDraft } from '../../../../packages/contracts/leave.ts'
import type { SkillDraft } from '../../../../packages/contracts/skills.ts'
import type { BaseAgentDraft } from '../../../../packages/contracts/agent-base.ts'
import type { InstructionDraft } from '../../../../packages/contracts/instructions.ts'
import { scopedDataset, visibleAccounts } from '../auth/policy.ts'
import { usernameOf, type AuthService } from '../auth/service.ts'

const string = { type: 'string' }
const roles = allRoles.filter(role => role !== 'superadmin')
const fields = (properties: object, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false })

export const accountFunctions = [
  { name: 'account_summary', description: 'Get current total, active/inactive and role counts of accounts visible to the agent. Excludes the Super Admin bootstrap identity.', parameters: fields({}) },
  { name: 'account_search', description: 'Find up to 20 users by username/display name, role or active state. Omit filters for a first page.', parameters: fields({
    query: string, role: { type: 'string', enum: roles }, active: { type: 'boolean' },
  }) },
  { name: 'account_get', description: 'Get one account by its exact username (never passwords, tokens or OT data).', parameters: fields({ username: string }, ['username']) },
  { name: 'account_departments', description: 'List valid department values for manager/employee role assignment.', parameters: fields({}) },
  { name: 'account_prepare', description: 'Prepare ONE draft for human review. Never writes an account. Create requires username, name, role; update uses existing username with optional new_username, name, role, department, employee, active. Enable/disable/reset_password require existing username. Manager requires department; employee requires department and employee code. Never ask for passwords in chat. Administrator accounts and administrator role grants cannot be drafted.', parameters: fields({
    operation: { type: 'string', enum: Object.keys(accountOperations) }, username: string, new_username: string,
    name: string, role: { type: 'string', enum: roles }, department: string, employee: string, active: { type: 'boolean' },
  }, ['operation', 'username']) },
] as const

const safeAccount = (user: UserProfile) => ({
  username: user.username, name: user.name, role: user.role, active: user.active,
  department: user.department, employee: user.employee,
})
const failure = (error: string) => ({ error })

export interface AccountToolSession {
  definitions?: readonly { name: string; description: string; parameters: Record<string, unknown> }[]
  execute(name: string, raw: string): Promise<unknown>
  cards: ExecutiveCard[]
  draft?: AccountDraft
  rosterDraft?: RosterDraft
  rosterUsed?: boolean
  leaveDraft?: LeaveDraft
  leaveUsed?: boolean
  skillDraft?: SkillDraft
  skillUsed?: boolean
  agentDraft?: BaseAgentDraft
  agentsUsed?: boolean
  instructionDraft?: InstructionDraft
  instructionsUsed?: boolean
  // Global system instructions (Instructions System) replacing the factory
  // baseline rules, and prompt text injected by the Skill System.
  systemInstructions?: string
  skillInstructions?: string
  knowledge?: KnowledgeHit[]
  calls: number
}

export function createAccountTools(
  auth: AuthService, readDataset: () => Promise<Dataset>, actor: UserProfile,
  token: string, delegated = false,
): AccountToolSession {
  const session: AccountToolSession = { cards: [], calls: 0, execute }
  async function execute(name: string, raw: string): Promise<unknown> {
    const current = await auth.authenticate(token)
    if ((!isAdministrator(actor.role) && !delegated) || !current || current.role !== actor.role || current.id !== actor.id || current.revision !== actor.revision)
      return failure('Access denied')
    if (++session.calls > 6 || raw.length > 3000) return failure('Tool limit reached')
    const schema = accountFunctions.find(tool => tool.name === name)
    let args: Record<string, unknown>
    try {
      args = JSON.parse(raw)
      if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) return failure('Unknown tool or invalid arguments')
      const properties = schema.parameters.properties as Record<string, { type: string; enum?: readonly string[] }>
      for (const [key, value] of Object.entries(args)) {
        const property = Object.hasOwn(properties, key) ? properties[key] : undefined
        if (!property || typeof value !== property.type || typeof value === 'string' && (value.length > 100 || property.enum && !property.enum.includes(value)))
          return failure('Invalid tool argument')
      }
      if (schema.parameters.required.some(key => !Object.hasOwn(args, key))) return failure('Missing tool argument')
    } catch { return failure('Invalid tool arguments') }
    if (name === 'account_departments') {
      const db = await readDataset()
      return { departments: (isAdministrator(current.role) ? db : scopedDataset(db, current)).catalog.departments }
    }
    // The bootstrap identity is never included in external model tool results.
    const accounts = visibleAccounts(await auth.list(), current).filter(account => account.role !== 'superadmin')
    if (name === 'account_summary') {
      const active = accounts.filter(user => user.active).length
      const counts = Object.fromEntries(roles.map(role => [role, accounts.filter(user => user.role === role).length]))
      session.cards = [
        { kind: 'kpi', title: 'บัญชีที่ Agent เข้าถึงได้', value: accounts.length, unit: 'บัญชี' },
        { kind: 'kpi', title: 'เปิดใช้งาน', value: active, unit: 'บัญชี' },
        { kind: 'kpi', title: 'ปิดใช้งาน', value: accounts.length - active, unit: 'บัญชี' },
        { kind: 'bar', title: 'บัญชีตามตำแหน่ง', unit: 'บัญชี', items: roles.map(role => ({ label: roleLabels[role], value: counts[role] })) },
      ]
      return { total: accounts.length, active, inactive: accounts.length - active, roles: counts }
    }
    if (name === 'account_search') {
      const query = String(args.query ?? '').trim().toLowerCase()
      const matches = accounts.filter(user =>
        (!query || (user.username + ' ' + user.name).toLowerCase().includes(query)) &&
        (!args.role || user.role === args.role) && (args.active === undefined || user.active === args.active))
      const results = matches.slice(0, 20)
      session.cards = [{ kind: 'table', title: 'ผลการค้นหาบัญชี (' + results.length + '/' + matches.length + ')',
        data: { columns: ['ชื่อผู้ใช้', 'ตำแหน่ง', 'สถานะ'], rows: results.map(user => [user.username, roleLabels[user.role], user.active ? 'ใช้งาน' : 'ปิดใช้งาน']) } }]
      return { matched: matches.length, accounts: results.map(({ username, role, active, department }) => ({ username, role, active, department })) }
    }
    const username = usernameOf(args.username)
    if (!username) return failure('Invalid username')
    const target = accounts.find(user => user.username === username)
    if (name === 'account_get') {
      if (!target) return failure('Account not found')
      session.cards = [{ kind: 'table', title: 'รายละเอียดบัญชี ' + target.username, data: {
        columns: ['ข้อมูล', 'ค่า'], rows: [
          ['ชื่อผู้ใช้', target.username], ['ชื่อที่แสดง', target.name], ['ตำแหน่ง', roleLabels[target.role]],
          ['สถานะ', target.active ? 'ใช้งาน' : 'ปิดใช้งาน'], ['แผนก', target.department ?? '—'], ['รหัสพนักงาน', target.employee ?? '—'],
        ],
      } }]
      return safeAccount(target)
    }
    if (name !== 'account_prepare') return failure('Unknown tool')
    if (!isAdministrator(current.role)) return failure('Access denied')
    if (session.draft) return failure('Only one draft per turn. A draft is already prepared.')
    const operation = args.operation as AccountOperation
    if (operation === 'create' ? !!target : !target) return failure(operation === 'create' ? 'Username already exists' : 'Account not found')
    if (target?.role === 'admin' || args.role === 'admin') return failure('Administrator accounts must be managed directly in Account Manager')
    if (!['create', 'update'].includes(operation) && Object.keys(args).some(key => !['operation', 'username'].includes(key)))
      return failure('Only username is allowed for this operation')
    if (operation === 'create' && args.new_username !== undefined) return failure('Use username to create an account')
    const role = args.role ?? target?.role
    const nameValue = String(args.name ?? target?.name ?? '').trim()
    const nextUsername = usernameOf(args.new_username ?? username)
    if (!isRole(role) || !nameValue || nameValue.length > 80 || !nextUsername ||
        accounts.some(user => user.username === nextUsername && user.id !== target?.id)) return failure('Missing or invalid account fields')
    const department = args.department ?? target?.department
    const employee = typeof args.employee === 'string' ? args.employee.toUpperCase() : target?.employee
    if (role === 'manager' || role === 'employee') {
      const db = await readDataset()
      if (typeof department !== 'string' || !db.catalog.departments.includes(department) ||
          role === 'employee' && (!employee || db.employees.get(employee)?.department !== department))
        return failure('Valid department and, for employee, a matching employee code are required')
    }
    session.draft = {
      operation, ...(target ? { id: target.id, revision: target.revision } : {}),
      user: {
        username: nextUsername, name: nameValue, role,
        active: operation === 'enable' ? true : operation === 'disable' ? false : (args.active as boolean | undefined) ?? target?.active ?? true,
        ...(role === 'manager' || role === 'employee' ? { department: department as string } : {}),
        ...(role === 'employee' ? { employee } : {}),
      },
    }
    return { prepared: true, saved: false, operation, account: session.draft.user, passwordRequiredInForm: operation === 'create' || operation === 'reset_password' }
  }
  return session
}
