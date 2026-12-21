import type { Catalog } from '../contracts/ask.ts'

export const shifts = {
  D: [7, 19],
  N: [19, 31],
  M: [8, 17],
} as const

export type Shift = keyof typeof shifts

export interface Employee {
  department: string
  roster: Map<string, Shift | 'OFF'>
  punches: number[]
}

export interface Leave {
  id: string
  start: string
  end: string
}

export interface RecordOT {
  id: string
  department: string
  date: string
  shift: Shift
  cover: boolean
  start: string
  end: string
  hours: number
}

export interface Dataset {
  catalog: Catalog
  employees: Map<string, Employee>
  leaves: Leave[]
  records: RecordOT[]
}

export const dateText = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10)
export const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 16)
export const onLeave = (leave: Leave, date: string) => date >= leave.start && date <= leave.end
export const employeeId = (cell: unknown) => String(cell).replace(/\s/g, '').toUpperCase()
