import { BOTTLE_VALUE, MACHINE_IDS, TARGET_RATE, type MachineId } from '../../shared/protocol.ts'

// What knowing the broken machine is worth. Without monitoring, somebody sees that no bottles come
// out and walks back from the end of the line, checking each machine until they find the cause.
// The line stands still meanwhile. The repair takes the same time either way, so it isn't counted.

export const MINUTE_VALUE = TARGET_RATE * BOTTLE_VALUE // R$ lost for each minute the line is stopped

/** Assumptions, not measurements. Visitors can change them. */
export interface Assumptions {
  minutesPerCheck: number
  stopsPerMonth: number
}
export const ASSUMED: Assumptions = { minutesPerCheck: 2, stopsPerMonth: 4 }

/** The machines somebody would check, in order. The last one is the broken one. */
export const searchPath = (broken: MachineId): MachineId[] =>
  MACHINE_IDS.slice(MACHINE_IDS.indexOf(broken)).toReversed()

export function savedOn(broken: MachineId, { minutesPerCheck }: Assumptions) {
  const checks = searchPath(broken).length
  const minutes = checks * minutesPerCheck
  return { checks, minutes, money: minutes * MINUTE_VALUE }
}

/** For a year in which every machine is equally likely to be the one that fails. */
export function savedPerYear(assumed: Assumptions): number {
  const total = MACHINE_IDS.reduce((sum, id) => sum + savedOn(id, assumed).money, 0)
  return (total / MACHINE_IDS.length) * assumed.stopsPerMonth * 12
}
