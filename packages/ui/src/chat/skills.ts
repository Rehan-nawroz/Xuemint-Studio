import { SKILL_IDS, type SkillId } from '@xuemint/schema';
import type { IconName } from '../components/Icon.js';
import type { MessageKey } from '../i18n/index.js';

/** One working method the composer can hand the editor, laid over its usual editing persona. */
export type ChatSkill = {
  id: SkillId;
  icon: IconName;
  label: MessageKey;
  hint: MessageKey;
  placeholder: MessageKey;
};

const META: Record<SkillId, Omit<ChatSkill, 'id'>> = {
  'integration-promo': {
    icon: 'spark',
    label: 'chat.skill.integrationPromo',
    hint: 'chat.skill.integrationPromoHint',
    placeholder: 'chat.skill.integrationPromoPlaceholder',
  },
};

/** Every skill the composer offers; ids come from the schema, so the route accepts the same set. */
export const CHAT_SKILLS: readonly ChatSkill[] = SKILL_IDS.map((id) => ({ id, ...META[id] }));

/** The skill a saved or incoming value names, when it is still one the composer knows. */
export function skillOf(value: unknown): ChatSkill | undefined {
  return typeof value === 'string' ? CHAT_SKILLS.find((skill) => skill.id === value) : undefined;
}
