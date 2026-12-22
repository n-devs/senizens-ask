// Shared definitions: manifest capability names and executable tool schemas
// are derived from the same source, so the UI cannot advertise phantom tools.
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}
const text = (description: string, maxLength = 200) => ({ type: 'string', description, maxLength })
const integer = (maximum: number, minimum = 0) => ({ type: 'integer', minimum, maximum })
const page = { limit: integer(20, 1), offset: integer(1000000) }
const timeFilters = {
  month: text('Month in YYYY-MM, defaults to the active chat month or latest available', 7),
  date: text('Optional exact shift start date YYYY-MM-DD', 10),
  department: text('Exact authorized department'),
  employee: text('Exact authorized employee ID', 80),
  status: text('present, late, early, late-early, review, no-scan, leave, off, off-work, or not-covered', 20),
}
const timePage = { limit: integer(12, 1), offset: integer(1000000) }
const rosterFilters = { month: text('Month YYYY-MM', 7), date: text('Exact shift date YYYY-MM-DD', 10), department: text('Authorized department'), employee: text('Authorized employee ID', 80), shift: text('D, N, M or OFF', 3) }
const leaveFilters = { month: rosterFilters.month, date: text('Exact calendar date YYYY-MM-DD', 10), department: rosterFilters.department, employee: rosterFilters.employee, state: text('pending, approved, rejected, cancelled, unknown', 12) }
const schema = text('Schema name'), table = text('Table name')
const collection = text('Collection name'), query = text('Search question', 500)
const filter = text('JSON filter object encoded as a string', 2000)
const key = text('Exact visible Redis key', 250)
const roleArg = text('Exact role: superadmin, admin, executive, hr, manager, employee', 12)
function tool(name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolDefinition {
  return { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } }
}

export const pluginToolDefinitions = {
  'system-settings': [tool('system_config_read', 'Read public feature configuration, without secrets or write access.')],
  'time-attendance': [
    tool('time_attendance_scope', 'List available months, departments and a page of employee IDs within the signed-in role scope.', timePage),
    tool('time_attendance_summary', 'Count time attendance statuses, late arrivals, early departures and incomplete or missing scans for the selected period and authorized scope. No-scan does not prove absence.', timeFilters),
    tool('time_attendance_daily', 'Read paginated daily shift and inferred in/out timestamps, attendance status and verified OT, using only authorized employees.', { ...timeFilters, ...timePage }),
    tool('time_attendance_exceptions', 'List late, early, missing or ambiguous attendance records needing review. Never interpret missing scans as confirmed absence.', { ...timeFilters, ...timePage }),
    tool('time_attendance_employee', 'Read one authorized employee’s shift schedule and daily attendance with de-duplicated scan timestamps. Overnight departures belong to the shift start date.', { ...timeFilters, ...timePage }, ['employee']),
  ],
  'roster-management': [
    tool('roster_scope', 'List available months, departments and employee IDs in your authorized roster scope.', { month: rosterFilters.month, ...timePage }),
    tool('roster_summary', 'Summarize published roster shifts, approved leave conflicts and missing assignments. Roster changes are isolated from attendance/OT.', rosterFilters),
    tool('roster_daily', 'Read effective planned shifts by month or day. Missing assignment never means day off.', { ...rosterFilters, ...timePage }),
    tool('roster_employee', 'Read one authorized employee’s planned roster by month.', { ...rosterFilters, ...timePage }, ['employee']),
    tool('roster_conflicts', 'List working shifts overlapping approved leave; do not assume staffing requirements.', { ...rosterFilters, ...timePage }),
    tool('roster_requests', 'Read permitted change request statuses, without reasons or reviewer identities.', { month: rosterFilters.month, state: text('pending, approved, rejected, cancelled', 12), ...timePage }),
    tool('roster_prepare_change', 'Manager only: prepare one unsaved shift change draft for human review and submission. Never submit or approve. Date may be in a new month.', { employee: rosterFilters.employee, date: rosterFilters.date, shift: rosterFilters.shift, reason: text('Work scheduling reason without sensitive details', 300) }, ['employee', 'date', 'shift', 'reason']),
  ],
  'leave-management': [
    tool('leave_scope', 'List available periods and role-authorized employee IDs.', { month: leaveFilters.month, ...timePage }),
    tool('leave_summary', 'Count leave applications, people and unique approved employee-calendar-days by authorized department. Not entitlement or working days.', leaveFilters),
    tool('leave_calendar', 'List daily numbers of approved and pending leave by authorized scope.', leaveFilters),
    tool('leave_list', 'Read authorized leave dates and statuses, excluding private details.', { ...leaveFilters, ...timePage }),
    tool('leave_employee', 'Read one authorized employee’s leave dates and statuses.', { ...leaveFilters, ...timePage }, ['employee']),
    tool('leave_requests', 'Read new leave workflow request statuses within authorized scope: manager review, HR final approval, or complete.', { ...leaveFilters, stage: text('manager, hr, complete', 8), ...timePage }),
    tool('leave_prepare_request', 'Employee only: prepare one unsaved application for human review. Cannot submit, approve, reject or cancel. Use generic type; never ask for medical details.', { startsOn: text('Start date YYYY-MM-DD', 10), endsOn: text('End date YYYY-MM-DD', 10), type: text('พักร้อน, ลากิจ, ลาป่วย, อื่นๆ', 20) }, ['startsOn', 'endsOn', 'type']),
  ],
  'knowledge-base': [
    tool('knowledge_list_documents', 'List knowledge documents whose audience includes the current role.', page),
    tool('knowledge_search', 'Search organization knowledge restricted to the current role. Return excerpts with source names.', { query, limit: integer(5, 1) }, ['query']),
  ],
  'skill-system': [
    tool('skill_list', 'List agent skills with assigned roles and active state. Active skills are already part of your instructions.', page),
    tool('skill_search', 'Find agent skills by keyword in name, description or instruction text.', { query }, ['query']),
    tool('skill_get', 'Read one agent skill in full, including its instruction text.', { id: text('Exact skill id', 40) }, ['id']),
    tool('skill_prepare', 'Administrators only: prepare ONE create or update draft for human review in the Skill System page. Never writes a skill. Give name, description, instructions and a comma-separated role audience.', {
      operation: text('create or update', 8), id: text('Exact skill id, required for update', 40),
      name: text('Skill name', 80), description: text('Short purpose of the skill', 200),
      instructions: text('Instruction text for agents, up to 2000 characters', 2000),
      audience: text('Comma-separated roles: superadmin, admin, executive, hr, manager, employee', 90),
    }, ['operation', 'name', 'description', 'instructions', 'audience']),
  ],
  'instructions-system': [
    tool('instruction_list', 'List the global system instructions every agent follows, with active state.', page),
    tool('instruction_get', 'Read one global instruction in full.', { id: text('Exact instruction id', 40) }, ['id']),
    tool('instruction_prepare', 'Super Admin only: prepare ONE create or update draft for a global instruction that every agent follows. Never writes.', {
      operation: text('create or update', 8), id: text('Exact instruction id, required for update', 40),
      title: text('Short rule name, up to 80 characters', 80),
      body: text('The rule text every agent follows, up to 1000 characters', 1000),
    }, ['operation', 'title', 'body']),
  ],
  'agent-system': [
    tool('agent_base_list', 'List the base agents of every role with persona summary, revision and update time.', page),
    tool('agent_base_get', 'Read one role base agent in full: persona, base instructions, focus areas, allowed tools, skills, knowledge documents and revision.', { role: roleArg }, ['role']),
    tool('agent_base_prepare', 'Super Admin only: prepare ONE update or reset draft for a role base agent. Every agent of that role inherits the change after human confirmation. Never writes. Reset needs only role and operation. Access lists are restrictions on top of plugin permissions, never grants.', {
      role: roleArg, operation: text('update or reset', 8),
      persona: text('New persona for the role agent, up to 300 characters', 300),
      instructions: text('Base instructions inherited by every agent of the role, up to 3000 characters', 3000),
      focus: text('Comma-separated focus areas, up to 5 items', 600),
      tools: text('Comma-separated allowed function tool names; empty means every tool the plugins permit', 4000),
      skills: text('Comma-separated allowed skill ids; empty means every role-assigned skill', 4000),
      knowledge: text('Comma-separated allowed knowledge document ids; empty means the whole role-audience knowledge base', 4000),
    }, ['role', 'operation']),
  ],
  'postgres-ui': [
    tool('postgres_list_tables', 'List PostgreSQL server information and table metadata, not individual records.'),
    tool('postgres_describe_table', 'Describe columns and approximate row count for one PostgreSQL table.', { schema, table }, ['schema', 'table']),
    tool('postgres_query', 'Read a bounded page of rows from an approved operational metadata table (attendance.imports, attendance.active_import or attendance.sources). Structured SELECT only; no arbitrary SQL or private records.', { schema, table, ...page }, ['schema', 'table']),
  ],
  'mongodb-ui': [
    tool('mongodb_list_collections', 'List MongoDB collections and estimated document counts.'),
    tool('mongodb_find', 'Read approved public app_config or plugin policy documents (not per-account state). Optional JSON filter.', { collection, filter, ...page }, ['collection']),
    tool('mongodb_count', 'Count matching approved app_config or plugin policy documents.', { collection, filter }, ['collection']),
  ],
  'redis-ui': [
    tool('redis_info', 'Read Redis version, memory, total key count and uptime.'),
    tool('redis_scan_keys', 'Scan public feature-cache and plugin policy keys. Private/authentication keys are never returned.', { pattern: text('Glob pattern'), cursor: text('SCAN cursor', 24) }),
    tool('redis_get_value', 'Read a public feature-cache or plugin policy value, never credentials or private account keys.', { key }, ['key']),
    tool('redis_get_ttl', 'Read TTL of a public feature-cache or plugin policy key.', { key }, ['key']),
  ],
  'chromadb-ui': [
    tool('chroma_list_collections', 'List ChromaDB collections and counts. Private agent memory is summarized only.'),
    tool('chroma_get_documents', 'Read approved knowledge collection records for your role. Does not read another agent’s memory.', { collection, ...page }, ['collection']),
    tool('chroma_search', 'Search role-authorized organization knowledge stored in ChromaDB.', { query, limit: integer(5, 1) }, ['query']),
  ],
} satisfies Record<string, ToolDefinition[]>

export type FunctionPlugin = keyof typeof pluginToolDefinitions
export const toolCapabilities = (id: FunctionPlugin) => pluginToolDefinitions[id].map(({ name, description }) =>
  ({ kind: 'tool' as const, name, description }))
