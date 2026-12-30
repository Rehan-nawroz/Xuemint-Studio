// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { LOCALE_LIST } from '../src/i18n/types.js';
import { formatLegalDate, legalFor } from '../src/legal/index.js';

describe('legal documents', () => {
  it('ships both documents in every locale with readable sections', () => {
    for (const { code } of LOCALE_LIST) {
      const { privacy, terms } = legalFor(code);
      for (const doc of [privacy, terms]) {
        expect(doc.summary.trim(), `${code} summary`).not.toBe('');
        expect(doc.contact.trim(), `${code} contact`).not.toBe('');
        expect(doc.sections.length, `${code} sections`).toBeGreaterThanOrEqual(5);
        for (const section of doc.sections) {
          expect(section.title.trim(), `${code} section title`).not.toBe('');
          expect(section.blocks.length, `${code} ${section.title}`).toBeGreaterThan(0);
          for (const block of section.blocks) {
            if (block.kind === 'paragraph') {
              expect(block.text.trim()).not.toBe('');
            } else {
              expect(block.items.length).toBeGreaterThan(0);
              for (const item of block.items) expect(item.trim()).not.toBe('');
            }
          }
        }
      }
      expect(formatLegalDate(code).trim(), `${code} effective date`).not.toBe('');
    }
  });
});
