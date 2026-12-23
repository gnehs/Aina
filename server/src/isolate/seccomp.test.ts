/** The list of system calls, read the way the kernel reads it: from its bytes, one step after another. */
import { describe, expect, test } from 'bun:test'
import { filterFor, type Processor } from './seccomp'

const machine: Readonly<Record<Processor, number>> = { x64: 0xc000003e, arm64: 0xc00000b7 }
const allowed = 0x7fff0000

/** The steps in the program's bytes, read once for the many calls it is asked about. */
function read(program: Uint8Array) {
  const bytes = new DataView(program.buffer, program.byteOffset, program.byteLength)
  return Array.from({ length: program.length / 8 }, (_, at) => ({
    code: bytes.getUint16(at * 8, true),
    ifTrue: bytes.getUint8(at * 8 + 2),
    ifFalse: bytes.getUint8(at * 8 + 3),
    value: bytes.getUint32(at * 8 + 4, true),
  }))
}

/** What the kernel would answer. Throws where the kernel would not take the program at all. */
function answer(steps: ReturnType<typeof read>, architecture: number, call: number, args: readonly number[]): number {
  let held = 0
  for (let at = 0; at < steps.length; at++) {
    const step = steps[at]
    if (!step) break
    const { code, ifTrue, ifFalse, value } = step
    if (code === 0x06) return value
    if (code === 0x05) at += value
    else if (code === 0x15) at += held === value ? ifTrue : ifFalse
    else if (code === 0x45) at += (held & value) !== 0 ? ifTrue : ifFalse
    else if (code === 0x20 && value % 4 === 0 && value < 64)
      held = value === 0 ? call : value === 4 ? architecture : value < 16 ? 0 : (args[(value - 16) / 8] ?? 0) >>> 0
    else throw new Error(`step ${at} is ${code} ${value}`)
  }
  throw new Error('no answer')
}

const pid = 5000
const crowd = (n: number) => Array.from({ length: n }, (_, i) => pid + i)
/** x32 calls are x64 ones with this bit. */
const x32 = 0x40000000
const numbers = Array.from({ length: 1024 }, (_, n) => [n, x32 + n]).flat()
/** Nobody's number, this process, one of its threads, a flag for a new thread, a name for memory. */
const asked = [0, 1, 2, 9, 15, pid, pid + 1, 0x10000, 0x53564d41, 0x7ffeffff, 0xffffffff]

/** Every call that gets through, and with which arguments. */
function through(processor: Processor, threads: readonly number[]): string[] {
  const program = read(filterFor(processor, pid, threads))
  const ask = (call: number, args: readonly number[]) => answer(program, machine[processor], call, args)
  return numbers.flatMap((call) => asked.flatMap((a) => (ask(call, [a, a]) === allowed ? [`${call} ${a}`] : [])))
}

describe.each(['x64', 'arm64'] as const)('%s', (processor) => {
  test('the same calls get through, however many threads the child has', () => {
    const few = through(processor, crowd(20))
    // Reading and writing what is open, and no file, socket, program or other process.
    const [read, write] = processor === 'x64' ? [0, 1] : [63, 64]
    expect(few).toContain(`${read} 0`)
    expect(few).toContain(`${write} 0`)
    const never = {
      x64: [2, 257, 437, 41, 42, 53, 49, 59, 322, 57, 58, 101, 310, 311, 434, 425, 272, 321, 317, 424],
      arm64: [56, 437, 198, 203, 199, 200, 221, 281, 117, 270, 271, 434, 425, 97, 280, 277, 424],
    }[processor]
    expect(few.filter((f) => never.includes(Number(f.split(' ')[0])) || Number(f.split(' ')[0]) >= x32)).toEqual([])
    for (const n of [60, 61, 62, 63, 124, 125, 126, 127, 128, 200, 254, 255, 256, 300, 513, 900])
      expect({ n, through: through(processor, crowd(n)) }).toEqual({ n, through: few })
  })

  test('every thread may be asked about and stopped, and no other', () => {
    const [affinity, tkill] = processor === 'x64' ? [204, 200] : [123, 130]
    for (const n of [20, 126, 300, 900]) {
      const program = read(filterFor(processor, pid, crowd(n)))
      const may = (call: number, id: number) => answer(program, machine[processor], call, [id]) === allowed
      for (const call of [affinity, tkill]) {
        expect(crowd(n).every((id) => may(call, id))).toBe(true)
        expect([pid - 1, pid + n, 1].filter((id) => may(call, id))).toEqual([])
      }
    }
  })

  test('a call made as another kind of processor ends the process', () => {
    const program = read(filterFor(processor, pid, crowd(300)))
    for (const other of [0x40000003, 0x40000028, machine[processor === 'x64' ? 'arm64' : 'x64']])
      expect(answer(program, other, 3, [])).toBe(0x80000000)
  })

  test('there is no list rather than one the kernel would not take or would read differently', () => {
    expect(filterFor(processor, pid, crowd(900)).length / 8).toBeLessThanOrEqual(4096)
    expect(() => filterFor(processor, pid, crowd(2000))).toThrow('4096')
  })
})
