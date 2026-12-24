import { defineAction } from '../actions/define'
import { type Skills, skillNames, skillsIn } from '../actions/skills'
import { fail } from '../core/errors'
import { z } from '../core/schema'
import { currentLanguage } from '../core/speaking'
import { text } from '../core/text'

/** Files are easy to look for in the wrong skill, so a miss says where the file is. */
const homeOf = (skills: Skills, file: string) => [...skills.values()].find((s) => s.files.has(file))?.name

export const readSkill = defineAction({
  name: 'skills.read',
  summary: text.skills.actions.read,
  mcp: { tool: 'read_skill' },
  scope: 'account',
  mutates: false,
  input: z.object({ skill: z.enum(skillNames).optional(), file: z.string().max(200).optional() }),
  example: { skill: 'build-app' },
  run(_ctx, input) {
    const skills = skillsIn(currentLanguage())
    const skill = input.skill && skills.get(input.skill)
    if (!skill) {
      if (input.file !== undefined) fail.invalid([{ path: 'skill', message: text.skills.issues.fileNeedsSkill }])
      return { skills: [...skills.values()].map(({ name, description }) => ({ skill: name, description })) }
    }
    const files = [...skill.files.keys()]
    if (input.file === undefined) return { skill: skill.name, content: skill.content, files }
    const content = skill.files.get(input.file)
    if (content === undefined) {
      return fail.invalid([
        { path: 'file', message: text.skills.issues.noFile(skill.name, files, homeOf(skills, input.file)) },
      ])
    }
    return { skill: skill.name, file: input.file, content }
  },
})
