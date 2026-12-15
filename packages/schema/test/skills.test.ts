import { expect, it } from 'vitest';
import { SKILL_IDS, isSkillId } from '../src/skills.js';

it('knows the integration promo skill and refuses anything else', () => {
  expect(SKILL_IDS).toContain('integration-promo');
  expect(isSkillId('integration-promo')).toBe(true);
  expect(isSkillId('Integration-Promo')).toBe(false);
  expect(isSkillId('other')).toBe(false);
  expect(isSkillId('')).toBe(false);
  expect(isSkillId(undefined)).toBe(false);
  expect(isSkillId(null)).toBe(false);
  expect(isSkillId(42)).toBe(false);
  expect(isSkillId({ skill: 'integration-promo' })).toBe(false);
});
