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
  /** Others pushed. What is here is left as it is: not committed or not pushed, */
  | 'behind'
  /** on another branch, */
  | 'branch'
  /** in the middle of a rebase, */
  | 'rebasing'
  /** or a file that git ignores, where the new version has one of its own. */
  | 'ignored'
  | 'failed'

const codes: Readonly<Record<number, CheckedOut | 'moved'>> = {
  ...{ 0: 'ready', 11: 'other', 12: 'behind', 13: 'branch', 14: 'rebasing', 15: 'ignored', 20: 'moved' },
}
/** `moved`: ready, and its files are no longer what they were. */
export const checkedOut = (code: number | null): CheckedOut | 'moved' => codes[code ?? -1] ?? 'failed'

/** `head`: what ~/app should have, or null when it only has to be there. */
export function checkoutScript(head: string | null): string {
  if (head !== null && !/^[0-9a-f]{40}$/.test(head)) throw new Error('not a commit')
  return `umask 077
# Nobody asked for these to run now, and they would run in the name of whoever came by.
export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null
export GIT_CONFIG_KEY_1=core.fsmonitor GIT_CONFIG_VALUE_1=false
cd ~ || exit 10
if [ ! -e app ] && [ ! -L app ]; then
  rm -rf .tmp/aina-checkout.*
  part=.tmp/aina-checkout.$$
  git clone -q ${repoUrl} "$part" && [ ! -e app ] && mv "$part" app && exit 0
  rm -rf "$part"
  exit 10
fi
[ -e app/.git ] && cd app && [ "$(git remote get-url origin)" = ${repoUrl} ] || exit 11
head=${head ?? ''}
[ -n "$head" ] || exit 0
git merge-base --is-ancestor "$head" HEAD && exit 0
git cat-file -e "$head" || git fetch -q origin || exit 10
[ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ] && exit 14
[ "$(git symbolic-ref -q --short HEAD)" = main ] || exit 13
# Before anyone is told to pull: git's own pull would replace these without a word.
while IFS= read -r -d '' new; do
  [ -e "$new" ] && git check-ignore -q -- "$new" && exit 15
done < <(git diff -z --name-only --no-renames --diff-filter=A "HEAD...$head")
[ -z "$(git status --porcelain)" ] && git merge-base --is-ancestor HEAD "$head" || exit 12
git merge -q --ff-only --no-overwrite-ignore "$head" || exit 15
exit 20
`
}
