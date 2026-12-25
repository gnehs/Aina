import { z } from 'zod'
import type { Issue } from './errors'
import { isIcon, similarIcons } from './icons'
import {
  type AddressId,
  type AgentId,
  type BuildId,
  type FileId,
  type InviteId,
  idPrefix,
  type LoginId,
  type LoginLinkId,
  type NodeId,
  type PasskeyId,
  type PersonaId,
  type ProjectId,
  type PushDeviceId,
  type RestorePointId,
  type Rev,
  type RunId,
  type SecretId,
  type SectionId,
  type TaskId,
  type TokenId,
  type TriggerId,
  type UploadId,
  type UserId,
  type ViewLinkId,
} from './ids'
import { translated } from './speaking'
import { text } from './text'

export { z }

const prefixed = <T>(prefix: string) =>
  z
    .string()
    .regex(new RegExp(`^${prefix}[0-9A-Z]{26}$`), { message: text.issues.invalidFormat })
    .transform((s) => s as T)

export const ProjectIdSchema = prefixed<ProjectId>(idPrefix.project)
export const NodeIdSchema = prefixed<NodeId>(idPrefix.node)
export const RestorePointIdSchema = prefixed<RestorePointId>(idPrefix.restorePoint)
export const UserIdSchema = prefixed<UserId>(idPrefix.user)
export const PasskeyIdSchema = prefixed<PasskeyId>(idPrefix.passkey)
export const LoginIdSchema = prefixed<LoginId>(idPrefix.login)
export const InviteIdSchema = prefixed<InviteId>(idPrefix.invite)
export const AgentIdSchema = prefixed<AgentId>(idPrefix.agent)
export const TokenIdSchema = prefixed<TokenId>(idPrefix.token)
export const PersonaIdSchema = prefixed<PersonaId>(idPrefix.persona)
/** A project or node icon: the name of one in the set (core/icons.ts). null puts back the default. */
export const IconSchema = z
  .string()
  .trim()
  .max(64)
  .superRefine((name, ctx) => {
    if (!isIcon(name)) ctx.addIssue({ code: 'custom', message: text.issues.unknownIcon(similarIcons(name)) })
  })
  .nullable()
export const FileIdSchema = prefixed<FileId>(idPrefix.file)
export const UploadIdSchema = prefixed<UploadId>(idPrefix.upload)
export const BuildIdSchema = prefixed<BuildId>(idPrefix.build)
export const AddressIdSchema = prefixed<AddressId>(idPrefix.address)
export const TriggerIdSchema = prefixed<TriggerId>(idPrefix.trigger)
export const RunIdSchema = prefixed<RunId>(idPrefix.run)
export const SecretIdSchema = prefixed<SecretId>(idPrefix.secret)
export const SectionIdSchema = prefixed<SectionId>(idPrefix.section)
export const ViewLinkIdSchema = prefixed<ViewLinkId>(idPrefix.viewLink)
export const PushDeviceIdSchema = prefixed<PushDeviceId>(idPrefix.pushDevice)
export const LoginLinkIdSchema = prefixed<LoginLinkId>(idPrefix.loginLink)
export const ChangeIdSchema = z.string().min(1)
export const TaskIdSchema = z
  .string()
  .min(1)
  .max(200)
  .transform((s) => s as TaskId)

/** The clock value a read returned. Every write that changes existing content carries one. */
export const BasisSchema = z
  .number({ message: text.issues.basis })
  .int()
  .nonnegative()
  .transform((n) => n as Rev)

export const TitleSchema = z.string().trim().min(1, { message: text.issues.titleBlank }).max(200)

/** One emoji, with what only means something inside it: joiners, skin tones, the colour selector. */
const emoji = /\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D(?=\p{Extended_Pictographic}))*/gu
/**
 * Characters nobody can see: line breaks and other controls, marks that turn the text around them the
 * other way, blanks of no width. With them a name can read as one it is not, or as no name at all.
 */
const unseen = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u
const something = /[\p{L}\p{N}\p{Extended_Pictographic}]/u

/**
 * One line that agents say about themselves and people read: a name, or the system they run on. It is
 * shown as text everywhere and decides nothing; this keeps what is shown and what is stored the same.
 */
const label = (blank: string) =>
  z
    .string()
    .trim()
    .max(64)
    .refine((s) => something.test(s), { message: blank })
    .refine((s) => !unseen.test(s.replace(emoji, '')), { message: text.issues.unseenCharacters })
    .transform((s) => s.normalize('NFC').replace(/\p{Zs}+/gu, ' '))
export const AgentNameSchema = label(text.issues.agentNameBlank)
export const AgentSystemSchema = label(text.issues.agentSystemBlank)

/** The login handle: stored lowercase, so 「Ann」 and 「ann」 are one account. */
export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{1,31}$/, { message: text.auth.usernameInvalid })

export const DisplayNameSchema = z.string().trim().min(1, { message: text.auth.displayNameBlank }).max(64)

export const passwordRules = { min: 10, max: 256 } as const

/** Characters as people count them, after the NFKC fold auth/passwords.ts applies before hashing. */
const passwordLength = (p: string) => [...p.normalize('NFKC')].length

/**
 * A new password: only its length counts (decision 05), in characters as people count them, so ten
 * Chinese characters are enough. Never trimmed: spaces are part of a password.
 */
export const NewPasswordSchema = z
  .string()
  .refine((p) => passwordLength(p) >= passwordRules.min, { error: () => text.auth.passwordTooShort(passwordRules.min) })
  .refine((p) => passwordLength(p) <= passwordRules.max, { error: () => text.auth.passwordTooLong(passwordRules.max) })

/** A password being checked. Bounded so a huge body cannot make argon2id hash megabytes. */
export const PasswordSchema = z
  .string()
  .min(1)
  .max(passwordRules.max * 4)

export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** IANA time zone from the browser. Anything unrecognized becomes UTC rather than an error the person can't fix. */
export const TimeZoneSchema = z.string().refine(isTimeZone).catch('UTC')

/** Fields every mutating action accepts on the wire, on top of its own input. */
export const writeMetaShape = {
  reason: z.string().trim().min(1).max(1000).optional(),
  task_id: TaskIdSchema.optional(),
  model: z.string().min(1).max(200).optional(),
  dry_run: z.boolean().optional(),
  /**
   * Who is writing, where several share one connection (docs/decisions/44). Every write tool lists it and
   * none describes it: the instructions and the refusal without it both say what to put.
   */
  as: AgentNameSchema.optional(),
}

/** zod issues → "哪裡錯、怎麼改" (spec §12). */
export function explainIssues(issues: readonly z.core.$ZodIssue[]): Issue[] {
  return issues.map((issue) => ({ path: issue.path.map(String).join('.') || '(root)', message: explain(issue) }))
}

/** Zod's own sentences are never shown, so whatever message there is one of ours. */
z.config({ localeError: () => '' })

function explain(issue: z.core.$ZodIssue): string {
  if (issue.message) return translated(issue.message)
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined ? text.issues.required : text.issues.expected(issue.expected)
    case 'too_small':
      return text.issues.tooSmall
    case 'too_big':
      return text.issues.tooBig
    case 'invalid_format':
      return text.issues.invalidFormat
    case 'unrecognized_keys':
      return text.joins.clauses(issue.keys.map(text.issues.unknownKey))
    case 'invalid_value':
      return text.issues.invalidValue(text.joins.list(issue.values.map(String)))
    default:
      return text.issues.generic
  }
}
