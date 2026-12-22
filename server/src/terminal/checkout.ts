/**
 * Puts the project's repo at ~/app, and moves it along when others pushed. It runs as the project's own
 * user, in its place, like any command. What nobody has committed is never touched: it only goes forward,
 * and only when there is nothing of the project's own in the way.
 */
import { repoUrl } from './door'

export type CheckedOut =
  | 'ready'
  /** ~/app is something else, and is left alone. */
  | 'other'
  /** Others pushed, and there is work here that has to be committed first. */
  | 'behind'
  | 'failed'

const codes: Readonly<Record<number, CheckedOut>> = { 0: 'ready', 11: 'other', 12: 'behind' }
export const checkedOut = (code: number | null): CheckedOut => codes[code ?? -1] ?? 'failed'

/** `head`: where aina says main is, or null when nobody has started the repo yet. */
export function checkoutScript(head: string | null): string {
  if (head !== null && !/^[0-9a-f]{40}$/.test(head)) throw new Error('not a commit')
  return `umask 077
# Nobody asked for these to run now, and they would run in the name of whoever came by.
export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null
export GIT_CONFIG_KEY_1=core.fsmonitor GIT_CONFIG_VALUE_1=false
cd ~ || exit 10
if [ ! -e app ] && [ ! -L app ]; then
  rm -rf .tmp/app.*
  part=.tmp/app.$$
  git clone -q ${repoUrl} "$part" && [ ! -e app ] && mv "$part" app && exit 0
  rm -rf "$part"
  exit 10
fi
[ -e app/.git ] && cd app && [ "$(git remote get-url origin)" = ${repoUrl} ] || exit 11
head=${head ?? ''}
[ -n "$head" ] || exit 0
git merge-base --is-ancestor "$head" HEAD && exit 0
git cat-file -e "$head" || git fetch -q origin || exit 10
[ "$(git symbolic-ref -q --short HEAD)" = main ] && [ -z "$(git status --porcelain)" ] || exit 12
git merge -q --ff-only "$head" || exit 12
`
}
