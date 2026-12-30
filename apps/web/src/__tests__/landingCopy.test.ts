import { describe, expect, it } from 'vitest';
import { LANDING_COPY, type LandingLocale } from '../i18n/landingCopy';

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

describe('landingCopy i18n dictionaries', () => {
  it('defines matching showcase tabs, workflow steps, shortcuts, rows, and FAQs for both locales', () => {
    const plain = LANDING_COPY.plain;
    const technical = LANDING_COPY.technical;

    expect(plain.inspect.tabs.map((t) => t.id)).toEqual(technical.inspect.tabs.map((t) => t.id));
    expect(plain.workflow.steps).toHaveLength(technical.workflow.steps.length);
    expect(plain.formatsAndShortcuts.shortcuts).toHaveLength(
      technical.formatsAndShortcuts.shortcuts.length
    );
    expect(plain.download.rows).toHaveLength(technical.download.rows.length);
    expect(plain.faq.items).toHaveLength(technical.faq.items.length);
  });

  it('keeps the plain locale free of technical jargon', () => {
    const plainText = collectStrings(LANDING_COPY.plain).join(' ');
    for (const jargon of [/\bWebRTC\b/i, /\bEXIF\b/i, /\bDINOv2\b/i, /\bPWA\b/i, /\bHEIF\b/i, /\bOPFS\b/i]) {
      expect(plainText).not.toMatch(jargon);
    }
  });

  it('does not mention minimap in any locale', () => {
    const locales: LandingLocale[] = ['plain', 'technical'];
    for (const locale of locales) {
      const text = collectStrings(LANDING_COPY[locale]).join(' ');
      expect(text).not.toMatch(/minimap/i);
    }
  });
});
