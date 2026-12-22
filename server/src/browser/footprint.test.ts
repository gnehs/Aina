import { expect, test } from 'bun:test'
import { footprintKb } from './footprint'

// Processes of their own: this one may give back what earlier tests held while it is being measured.
async function holding(mb: number): Promise<number> {
  const program = `const held = new Uint8Array(${mb} * 1024 * 1024).fill(1); console.log(held.length); setInterval(() => held, 1000)`
  const child = Bun.spawn([process.execPath, '-e', program], { stdout: 'pipe' })
  try {
    await child.stdout.getReader().read()
    return footprintKb(child.pid) ?? 0
  } finally {
    child.kill()
    await child.exited
  }
}

test.if(process.platform === 'darwin')('reads what macOS charges a process for', async () => {
  const [little, much] = await Promise.all([holding(1), holding(201)])
  expect(much - little).toBeGreaterThan(150 * 1024)
  expect(much - little).toBeLessThan(250 * 1024)
  expect(footprintKb(2_000_000_000)).toBeNull()
})
