// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONSOLAS_FONT_STACK, FONT_FAMILY_STACKS } from './types';

const CSS = readFileSync(resolve(__dirname, '../../app/globals.css'), 'utf8');
const NODE_VISUAL = readFileSync(
  resolve(__dirname, '../../components/dashboard/knowledge-graph3d/node-visual.ts'),
  'utf8'
);

function cssFontSans(): string {
  const match = CSS.match(/--font-sans\s*:\s*([^;]+);/);
  if (!match) throw new Error('--font-sans token not found');
  return match[1].trim();
}

function fontFamilies(stack: string): string[] {
  return stack.split(',').map((entry) => entry.trim().replace(/^["']|["']$/g, ''));
}

describe('Consolas global font contract', () => {
  it('uses one shared stack for CSS, the default preset and legacy Geist', () => {
    expect(cssFontSans()).toBe(CONSOLAS_FONT_STACK);
    expect(FONT_FAMILY_STACKS.consolas).toBe(CONSOLAS_FONT_STACK);
    expect(FONT_FAMILY_STACKS.geist).toBe('var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif');
  });

  it('keeps Latin monospace fallbacks before Chinese fallbacks', () => {
    const families = fontFamilies(CONSOLAS_FONT_STACK);
    expect(families[0]).toBe('Consolas');
    expect(families[families.length - 1]).toBe('monospace');

    const latinMonospace = [
      'Cascadia Mono',
      'ui-monospace',
      'Menlo',
      'Monaco',
      'Liberation Mono',
      'DejaVu Sans Mono',
      'Noto Sans Mono',
    ];
    const chinese = [
      'PingFang SC',
      'Hiragino Sans GB',
      'Microsoft YaHei',
      'Noto Sans CJK SC',
      'Source Han Sans SC',
    ];

    for (const latin of latinMonospace) {
      expect(families.indexOf(latin)).toBeGreaterThan(0);
      for (const cjk of chinese) {
        expect(families.indexOf(latin)).toBeLessThan(families.indexOf(cjk));
      }
    }
    for (const cjk of chinese) {
      expect(families.indexOf(cjk)).toBeLessThan(families.length - 1);
    }
  });

  it('uses the shared Consolas stack for 3D knowledge graph labels', () => {
    expect(NODE_VISUAL).toContain("import { CONSOLAS_FONT_STACK } from '@/lib/theme/types';");
    expect(NODE_VISUAL).toContain('label.fontFace = CONSOLAS_FONT_STACK;');
  });

  it('leaves the semantic code and ID monospace token unchanged', () => {
    expect(CSS).toMatch(/--font-mono\s*:\s*var\(--font-geist-mono\)\s*;/);
  });
});
