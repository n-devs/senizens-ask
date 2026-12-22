import type { ToolDefinition } from '../../../../packages/contracts/plugin-tools.ts'
import type { ExecutiveCard } from '../../../../packages/contracts/ask.ts'
import { sensitiveName, masked } from '../databases/safety.ts'

export type ToolArgs = Record<string, unknown>
export function parseToolArgs(definition: ToolDefinition, raw: string): ToolArgs | undefined {
  try {
    const args = JSON.parse(raw)
    if (!args || typeof args !== 'object' || Array.isArray(args)) return
    const properties = definition.parameters.properties as Record<string, { type: string; maxLength?: number; minimum?: number; maximum?: number }>
    const required = definition.parameters.required as string[]
    if (required.some(key => !Object.hasOwn(args, key))) return
    for (const [key, value] of Object.entries(args)) {
      const prop = Object.hasOwn(properties, key) ? properties[key] : undefined
      if (!prop) return
      if (prop.type === 'string') {
        if (typeof value !== 'string' || !value.trim() || value.length > (prop.maxLength ?? 200)) return
      } else if (prop.type === 'integer') {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < (prop.minimum ?? 0) || value > (prop.maximum ?? 20)) return
      } else if (typeof value !== prop.type) return
    }
    return args
  } catch { return undefined }
}

// The provider is external: bound every value and remove known credential
// shapes, including credentials accidentally stored in free text.
export function safeToolText(value: string) {
  let result = value
  for (const [key, secret] of Object.entries(process.env)) {
    if (secret && secret.length >= 8 && (sensitiveName.test(key) || /(?:URL|URI)$/.test(key))) result = result.replaceAll(secret, masked)
  }
  return result.replace(/\b(?:sk-[\w.-]{8,}|Bearer\s+[\w.-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi, masked)
    .replace(/(?:postgres(?:ql)?|mongodb(?:\+srv)?|redis(?:s)?):\/\/[^\s"'<>]+/gi, masked)
    .replace(/((?:password|api[_ -]?key|secret|token|รหัสผ่าน)\s*[:=]\s*)[^\s,;]+/gi, '$1' + masked)
    .slice(0, 1200)
}
export function safeToolValue(value: unknown, depth = 0, budget = { chars: 7000 }): unknown {
  if (depth > 8 || budget.chars <= 0) return '[truncated]'
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') return value ?? null
  if (typeof value === 'string' || typeof value === 'bigint') {
    const result = safeToolText(String(value)).slice(0, budget.chars)
    budget.chars -= result.length
    return result
  }
  if (Array.isArray(value)) return value.slice(0, 50).map(item => safeToolValue(item, depth + 1, budget))
  if (typeof value !== 'object' || value instanceof Uint8Array) return masked
  return Object.fromEntries(Object.entries(value).slice(0, 50).map(([key, item]) => {
    budget.chars -= key.length
    return [safeToolText(key), sensitiveName.test(key) ? masked : safeToolValue(item, depth + 1, budget)]
  }))
}

const display = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value) ?? '—'
export function resultCard(title: string, rows: Record<string, unknown>[]): ExecutiveCard {
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))].slice(0, 10)
  return { kind: 'table', title, data: { columns, rows: rows.slice(0, 12).map(row => columns.map(key => display(row[key]).slice(0, 300))) } }
}
