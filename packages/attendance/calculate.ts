import { clock, dateText, onLeave, shifts } from './model.ts'
import type { Employee, Leave, RecordOT, Shift } from './model.ts'

const hour = 3600
const day = 24 * hour

// Excel local clock, represented as seconds without timezone conversion.
export function overtime(shift: Shift, cover: boolean, exitSecondsFromMidnight: number) {
  const [start, end] = shifts[shift]
  const threshold = (cover ? start + 1 : end) * hour
  return Math.max(0, Math.floor((exitSecondsFromMidnight - threshold) / 1800) / 2)
}

export function calculate(employees: Map<string, Employee>, leaves: Leave[]) {
  const records: RecordOT[] = []
  const flags = { duplicates: 0, unmatched: 0, roster: 0, leave: 0 }

  for (const [id, employee] of employees) {
    const scans: number[] = []
    for (const time of employee.punches.toSorted((a, b) => a - b)) {
      if (time - (scans.at(-1) ?? -Infinity) <= 60) flags.duplicates++
      else scans.push(time)
    }

    const daytime = [...employee.roster.values()].includes('M')
    for (let i = 0; i < scans.length; i++) {
      const entry = scans[i]
      const exit = scans[i + 1]
      const date = dateText(entry)
      const midnight = entry - (entry % day)
      const planned = employee.roster.get(date)
      const shift: Shift = daytime ? 'M' : entry - midnight < 12 * hour ? 'D' : 'N'
      const [start, end] = shifts[shift]
      // Infer direction from shift windows. Do not consume the next valid entry on a missing exit.
      if (
        !planned ||
        !exit ||
        Math.abs(entry - midnight - start * hour) > hour ||
        Math.abs(exit - midnight - end * hour) > 3 * hour
      ) {
        flags.unmatched++
        continue
      }
      i++
      const cover = planned === 'OFF'
      if (!cover && planned !== shift) {
        flags.roster++
        continue
      }
      if (leaves.some((row) => row.id === id && onLeave(row, date))) {
        flags.leave++
        continue
      }
      records.push({
        id,
        department: employee.department,
        date,
        shift,
        cover,
        start: clock(entry),
        end: clock(exit) + (date !== dateText(exit) ? ' +1' : ''),
        hours: overtime(shift, cover, exit - midnight),
      })
    }
  }
  return { records, flags }
}
