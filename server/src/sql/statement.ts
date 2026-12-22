/**
 * What an agent wrote, made safe to hand to SQLite: one statement that reads. SQLite never sees the text
 * itself but this copy of it, without comments and starting with SELECT, WITH or VALUES. ATTACH and
 * VACUUM INTO, which open files, are statements of their own and cannot appear inside one of those.
 */
export type Refusal = 'empty' | 'many' | 'notRead' | 'parameter' | 'forbidden' | 'unclosed'
export type Statement = { readonly ok: true; readonly sql: string } | { readonly ok: false; readonly why: Refusal }

const refuse = (why: Refusal): Statement => ({ ok: false, why })

const space = /[ \t\n\f\r]+/y
const comment = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y
const quoted = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]/y
const word = /[A-Za-z0-9_\u0080-\uffff][A-Za-z0-9_$\u0080-\uffff]*/y

/** Load native code or take a raw pointer. SQL has no escapes in names, so looking for the letters is enough. */
const forbidden = /load_extension|fts3_tokenizer/i

export function statementOf(text: string): Statement {
  if (forbidden.test(text)) return refuse('forbidden')
  let sql = ''
  let at = 0
  let ended = false
  const take = (re: RegExp) => {
    re.lastIndex = at
    const found = re.exec(text)?.[0]
    if (found !== undefined) at += found.length
    return found
  }
  while (at < text.length) {
    if (take(space) !== undefined || take(comment) !== undefined) {
      sql += ' '
      continue
    }
    if (ended) return refuse('many')
    const name = take(quoted)
    if (name !== undefined) {
      sql += name.startsWith('"') ? strict(name) : name
      continue
    }
    const plain = take(word)
    if (plain !== undefined) {
      sql += plain
      continue
    }
    const c = text[at++] ?? ''
    if (c === ';') ended = true
    else if (`'"\`[`.includes(c)) return refuse('unclosed')
    // An unbound parameter reads as NULL and quietly finds nothing.
    else if ('?:@$'.includes(c)) return refuse('parameter')
    else sql += c
  }
  const clean = sql.trim()
  if (clean === '') return refuse('empty')
  return /^(?:select|with|values)\b/i.test(clean) ? { ok: true, sql: clean } : refuse('notRead')
}

/**
 * A name in double quotes that matches no column is a piece of text to SQLite, so a typo would compare
 * with that text and find nothing. In backquotes it can only be a name, and a typo is an error.
 */
const strict = (name: string) => `\`${name.slice(1, -1).replaceAll('""', '"').replaceAll('`', '``')}\``
