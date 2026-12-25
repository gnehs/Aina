/** Push notifications, as a person manages their own (docs/decisions/72). No agent and no app can call any. */
import { defineAction } from '../actions/define'
import { pushKinds } from '../core/push'
import { NodeIdSchema, ProjectIdSchema, PushDeviceIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const own = { mcp: null, humanOnly: true, scope: 'account' } as const
const Subscription = {
  /** What the browser gave: the push service's address and two keys. */
  endpoint: z.string().max(1000),
  p256dh: z.string().max(200),
  auth: z.string().max(100),
}
const exampleDevice = 'psh_01J00000000000000000000000'
const exampleSubscription = {
  endpoint: 'https://push.example.com/send/abc',
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
}

export const pushSettings = defineAction({
  ...own,
  name: 'account.push_settings',
  summary: text.actions.pushSettings,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.push.settings(ctx.session),
})

export const pushSubscribe = defineAction({
  ...own,
  name: 'account.push_subscribe',
  summary: text.actions.pushSubscribe,
  mutates: true,
  input: z.object(Subscription),
  example: exampleSubscription,
  run: (ctx, input) => ctx.services.push.subscribe(ctx.session, input),
})

export const pushRenew = defineAction({
  ...own,
  name: 'account.push_renew',
  summary: text.actions.pushRenew,
  mutates: true,
  input: z.object({ from: z.string().max(1000), ...Subscription }),
  example: { from: exampleSubscription.endpoint, ...exampleSubscription },
  run: (ctx, { from, ...subscription }) => ctx.services.push.renew(ctx.session, from, subscription),
})

export const pushRemove = defineAction({
  ...own,
  name: 'account.push_remove',
  summary: text.actions.pushRemove,
  mutates: true,
  input: z.object({ deviceId: PushDeviceIdSchema }),
  example: { deviceId: exampleDevice },
  run: (ctx, input) => ctx.services.push.remove(ctx.session, input.deviceId),
})

export const pushSetKind = defineAction({
  ...own,
  name: 'account.push_set_kind',
  summary: text.actions.pushSetKind,
  mutates: true,
  input: z.object({ kind: z.enum(pushKinds), on: z.boolean() }),
  example: { kind: 'help', on: false },
  run: (ctx, input) => ctx.services.push.setKind(ctx.session, input.kind, input.on),
})

export const pushTest = defineAction({
  ...own,
  name: 'account.push_test',
  summary: text.actions.pushTest,
  mutates: true,
  input: z.object({ deviceId: PushDeviceIdSchema }),
  example: { deviceId: exampleDevice },
  run: (ctx, input) => ctx.services.push.test(ctx.session, input.deviceId),
})

export const pushSeen = defineAction({
  ...own,
  name: 'account.push_seen',
  summary: text.actions.pushSeen,
  // Kept in memory only, and said every few seconds.
  mutates: false,
  input: z.object({
    screen: z.union([z.object({ node: NodeIdSchema }), z.object({ automation: ProjectIdSchema })]).nullable(),
  }),
  example: { screen: null },
  run: (ctx, input) => ctx.services.push.seen(ctx.session, input.screen),
})
