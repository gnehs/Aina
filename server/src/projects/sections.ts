/** A person's own sections of the sidebar. Theirs alone, like the order of the projects (projects.move). */
import { defineAction } from '../actions/define'
import { ProjectIdSchema, SectionIdSchema, TitleSchema, z } from '../core/schema'
import { text } from '../core/text'

const example = 'sct_01JEXAMPLE0000000000000000'

/** `projectIds` go into it at once, so filing into a new section and bringing back a deleted one are one call. */
export const createSection = defineAction({
  name: 'sections.create',
  summary: text.actions.createSection,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({
    name: TitleSchema,
    afterId: SectionIdSchema.nullable(),
    projectIds: z.array(ProjectIdSchema).max(1000),
  }),
  example: { name: text.examples.section, afterId: null, projectIds: [] },
  run: (ctx, input) => ctx.services.sections.create(ctx.session, input),
})

export const renameSection = defineAction({
  name: 'sections.rename',
  summary: text.actions.renameSection,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ sectionId: SectionIdSchema, name: TitleSchema }),
  example: { sectionId: example, name: text.examples.section },
  run: (ctx, input) => ctx.services.sections.rename(ctx.session, input.sectionId, input.name),
})

export const moveSection = defineAction({
  name: 'sections.move',
  summary: text.actions.moveSection,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ sectionId: SectionIdSchema, afterId: SectionIdSchema.nullable() }),
  example: { sectionId: example, afterId: null },
  run: (ctx, input) => ctx.services.sections.move(ctx.session, input.sectionId, input.afterId),
})

export const deleteSection = defineAction({
  name: 'sections.delete',
  summary: text.actions.deleteSection,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ sectionId: SectionIdSchema }),
  example: { sectionId: example },
  run: (ctx, input) => ctx.services.sections.delete(ctx.session, input.sectionId),
})
