/**
 * Password managers may fill the reader's own login to Aina and nothing else. They guess, and one that takes the
 * name of an invited person for a username covers the field with the reader's logins. So every field says whether it
 * may be filled, and only the ones below may.
 */
import { expect, test } from 'bun:test'
import { parseSync } from 'vite'

const fillable: Record<string, string[]> = {
  'ui/LoginPage.tsx': ['username', 'password'],
  'ui/settings/AccountSettings.tsx': ['username', 'currentPassword', 'newPassword'],
}

type Node = { type: string } & Record<string, unknown>
const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && 'type' in x
function* within(x: unknown): Generator<Node> {
  if (Array.isArray(x)) for (const each of x) yield* within(each)
  else if (isNode(x)) {
    yield x
    for (const each of Object.values(x)) yield* within(each)
  }
}
const nameOf = (x: unknown) => (isNode(x) && typeof x.name === 'string' ? x.name : '')
const stringsIn = (x: unknown) =>
  [...within(x)].flatMap((n) => (n.type === 'Literal' && typeof n.value === 'string' ? [n.value] : []))

const notText = /^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/

/** The text fields of a file by their `name`, each with what is wrong with it, or null. */
function fieldsOf(file: string, source: string) {
  const { program, errors } = parseSync(file, source, { lang: 'tsx' })
  if (errors.length) throw new Error(`${file}: ${errors[0]?.message}`)
  const nodes = [...within(program)]
  /** What a field is called in the package it comes from. The ones of `@aina/ui` take "off" for all of it. */
  const imported = new Map<string, 'ours' | 'bare'>()
  for (const n of nodes) {
    if (n.type !== 'ImportDeclaration') continue
    const from = stringsIn(n.source)[0] ?? ''
    for (const s of within(n.specifiers)) {
      const called = nameOf(s.imported)
      if (from === '@aina/ui' && /^(Input|Textarea)$/.test(called)) imported.set(nameOf(s.local), 'ours')
      if (from.startsWith('@ui-sdk/') && /Input$/.test(called) && called !== 'FileInput')
        imported.set(nameOf(s.local), 'bare')
    }
  }
  return nodes.flatMap((n) => {
    if (n.type !== 'JSXOpeningElement' || !Array.isArray(n.attributes)) return []
    const tag = nameOf(n.name)
    const kind = tag === 'input' || tag === 'textarea' ? 'bare' : imported.get(tag)
    if (!kind) return []
    const attributes: Node[] = n.attributes.filter(isNode)
    const said = (what: string) => attributes.find((a) => a.type === 'JSXAttribute' && nameOf(a.name) === what)
    const types = stringsIn(said('type')?.value)
    if (types.length && types.every((t) => notText.test(t))) return []
    const autoComplete = stringsIn(said('autoComplete')?.value)
    const out = attributes.some((a) => a.type === 'JSXSpreadAttribute' && nameOf(a.argument) === 'noAutofill')
    const keptOut = out
      ? autoComplete.every((v) => v === 'off' || v === 'new-password')
      : kind === 'ours' && autoComplete.join() === 'off'
    const line = source.slice(0, Number(n.start)).split('\n').length
    return [{ name: stringsIn(said('name')?.value)[0] ?? '', where: `${file}:${line} <${tag}>`, keptOut }]
  })
}

test('only the login to Aina may be filled in by a password manager', async () => {
  const root = `${import.meta.dir}/`
  const fields = await Promise.all(
    [...new Bun.Glob('**/*.tsx').scanSync(root)].map(async (file) => ({
      file,
      fields: fieldsOf(file, await Bun.file(root + file).text()),
    })),
  )
  expect(fields.flatMap((f) => f.fields).length).toBeGreaterThan(50)
  // Give an Input `autoComplete="off"`, and any other field `{...noAutofill}` from '@aina/ui/no-autofill'.
  expect(
    fields.flatMap((f) =>
      f.fields.filter((x) => !x.keptOut && !fillable[f.file]?.includes(x.name)).map((x) => x.where),
    ),
  ).toEqual([])
  const open = fields.flatMap((f) => f.fields.filter((x) => !x.keptOut).map((x) => `${f.file} ${x.name}`))
  expect(open.toSorted()).toEqual(
    Object.entries(fillable)
      .flatMap(([file, names]) => names.map((name) => `${file} ${name}`))
      .toSorted(),
  )
})

test('knows a field that says nothing, or says it only to the browser', () => {
  const kept = (jsx: string) =>
    fieldsOf('a.tsx', `import { Input as TextInput } from '@aina/ui'\nexport const a = ${jsx}`).map((f) => f.keptOut)
  expect(kept('<input />')).toEqual([false])
  expect(kept('<input autoComplete="off" />')).toEqual([false])
  expect(kept('<input {...noAutofill} />')).toEqual([true])
  expect(kept('<input {...noAutofill} autoComplete="username" />')).toEqual([false])
  expect(kept('<input type={hidden ? "password" : "text"} {...rest} />')).toEqual([false])
  expect(kept('<TextInput />')).toEqual([false])
  expect(kept('<TextInput autoComplete="off" />')).toEqual([true])
  expect(kept('<input type="checkbox" />')).toEqual([])
})
