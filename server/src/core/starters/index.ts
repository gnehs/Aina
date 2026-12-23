/** The sample projects a new account gets, and that 「新增專案」 offers. */
export const sampleKinds = ['welcome', 'travel'] as const
export type SampleKind = (typeof sampleKinds)[number]
