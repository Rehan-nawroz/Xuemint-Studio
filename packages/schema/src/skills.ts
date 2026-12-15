/**
 * Skills a chat turn can carry. The UI picker, the chat route and the agent prompt all read this
 * one list, so an id the composer can send is always one the prompt knows how to brief.
 */
export const SKILL_IDS = ['integration-promo'] as const;

export type SkillId = (typeof SKILL_IDS)[number];

/** True only for an exact id this studio can brief the editor with; anything else is refused. */
export function isSkillId(value: unknown): value is SkillId {
  return typeof value === 'string' && (SKILL_IDS as readonly string[]).includes(value);
}
