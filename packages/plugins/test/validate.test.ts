import { describe, expect, it } from 'vitest';
import { XuemintError } from '@xuemint/schema';
import { assertPluginInput, validateJsonSchema } from '../src/index.js';

const schema = {
  type: 'object',
  required: ['name', 'size'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 3, pattern: '^[a-z]+$' },
    size: { type: 'number', minimum: 12, maximum: 120, multipleOf: 2 },
    count: { type: 'integer' },
    mode: { enum: ['a', 'b'] },
    tags: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string' } },
    nested: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } },
  },
};

describe('plugin input validation', () => {
  it('accepts a complete value', () => {
    expect(
      validateJsonSchema(schema, {
        name: 'title',
        size: 48,
        count: 2,
        mode: 'a',
        tags: ['opening'],
        nested: { ok: true },
      }),
    ).toEqual([]);
  });

  it('reports every field that is wrong', () => {
    const errors = validateJsonSchema(schema, {
      name: 'X',
      size: 121,
      count: 2.5,
      mode: 'c',
      tags: ['one', 'one'],
      nested: { ok: 'yes' },
      extra: true,
    });
    expect(errors).toContain('$.name must be at least 3 characters');
    expect(errors).toContain('$.name does not match the required pattern');
    expect(errors).toContain('$.size must be at most 120');
    expect(errors).toContain('$.count must be an integer');
    expect(errors).toContain('$.mode must be one of the listed values');
    expect(errors).toContain('$.tags contains a duplicate item');
    expect(errors).toContain('$.nested.ok must be a boolean');
    expect(errors).toContain('$.extra is not a recognised field');
  });

  it('reports missing required fields', () => {
    const errors = validateJsonSchema(schema, {});
    expect(errors).toContain('$.name is required');
    expect(errors).toContain('$.size is required');
  });

  it('honours boolean schemas and combinators', () => {
    expect(validateJsonSchema(false, 1)).toHaveLength(1);
    expect(validateJsonSchema(true, 1)).toEqual([]);
    expect(validateJsonSchema({ anyOf: [{ type: 'string' }, { type: 'number' }] }, true)).toEqual([
      'the input does not match any allowed shape',
    ]);
    expect(validateJsonSchema({ oneOf: [{ type: 'number' }, { type: 'integer' }] }, 2)).toEqual([
      'the input must match exactly one allowed shape',
    ]);
    expect(validateJsonSchema({ not: { type: 'string' } }, 'text')).toEqual(['the input matches a shape it must not match']);
  });
});

describe('plugin input errors', () => {
  it('names the plugin and action', () => {
    try {
      assertPluginInput(schema, {}, 'demo.tools', 'add-title');
      throw new Error('The input was accepted.');
    } catch (error) {
      expect(error).toBeInstanceOf(XuemintError);
      expect((error as XuemintError).code).toBe('PLUGIN_INPUT_INVALID');
      expect((error as XuemintError).message).toContain('demo.tools');
      expect((error as XuemintError).message).toContain('add-title');
    }
  });
});
