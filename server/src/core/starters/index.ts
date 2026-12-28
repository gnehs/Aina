/** The sample projects 「新增專案」 offers. A new account gets the first two. */
export const sampleKinds = ['welcome', 'travel', 'food'] as const
export type SampleKind = (typeof sampleKinds)[number]
