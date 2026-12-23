import { writeFileSync } from 'node:fs'
import { toolGroups } from '../adapters/mcp-groups'
import { cleanupTempDirs } from './tmp'
import { listedTools, sizeOf } from './tool-list'

/**
 * `bun run --cwd server tools:size`: how long the tool list is, all of it and with each group asked for.
 * With a file name after it, also writes the whole list there.
 */
const tools = await listedTools()
const sizes: Record<string, ReturnType<typeof sizeOf>> = { all: sizeOf(tools) }
for (const group of Object.keys(toolGroups)) sizes[`?tools=${group}`] = sizeOf(await listedTools(group))
console.table(sizes)
const [out] = process.argv.slice(2)
if (out) writeFileSync(out, JSON.stringify(tools, null, 1))
cleanupTempDirs()
