import { XuemintError } from '@xuemint/schema';

type Schema = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => equal(item, b[index]));
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => equal(a[key], b[key]));
  }
  return false;
}

function matchesType(type: string, value: unknown): boolean {
  if (type === 'object') return isRecord(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'string') return typeof value === 'string';
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'null') return value === null;
  return true;
}

function label(path: string): string {
  return path === '$' ? 'the input' : path;
}

/**
 * The manifest's input is JSON Schema, so the host validates it before a plugin handler runs.
 * This is the small, predictable subset plugin authors need; unknown keywords are ignored rather
 * than rejected, which keeps manifests portable.
 */
export function validateJsonSchema(schema: unknown, value: unknown, path = '$'): string[] {
  if (schema === true || schema === undefined) return [];
  if (schema === false) return [`${label(path)} is not allowed`];
  if (!isRecord(schema)) return [`${label(path)} has a schema that is not an object`];
  const errors: string[] = [];
  const type = schema.type;
  if (typeof type === 'string') {
    if (!matchesType(type, value)) errors.push(`${label(path)} must be ${type === 'integer' ? 'an integer' : `a ${type}`}`);
  } else if (Array.isArray(type) && type.length > 0) {
    const allowed = type.filter((entry): entry is string => typeof entry === 'string');
    if (!allowed.some((entry) => matchesType(entry, value))) errors.push(`${label(path)} must be one of: ${allowed.join(', ')}`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((entry) => equal(entry, value))) {
    errors.push(`${label(path)} must be one of the listed values`);
  }
  if ('const' in schema && !equal(schema.const, value)) errors.push(`${label(path)} must equal the constant value`);

  if (typeof value === 'string') {
    const length = [...value].length;
    if (typeof schema.minLength === 'number' && length < schema.minLength) errors.push(`${label(path)} must be at least ${schema.minLength} characters`);
    if (typeof schema.maxLength === 'number' && length > schema.maxLength) errors.push(`${label(path)} must be at most ${schema.maxLength} characters`);
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern, 'u').test(value)) errors.push(`${label(path)} does not match the required pattern`);
      } catch {
        errors.push(`${label(path)} has an invalid pattern in its schema`);
      }
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${label(path)} must be at least ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${label(path)} must be at most ${schema.maximum}`);
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) errors.push(`${label(path)} must be greater than ${schema.exclusiveMinimum}`);
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) errors.push(`${label(path)} must be less than ${schema.exclusiveMaximum}`);
    if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0 && !Number.isInteger(value / schema.multipleOf)) {
      errors.push(`${label(path)} must be a multiple of ${schema.multipleOf}`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(`${label(path)} needs at least ${schema.minItems} items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(`${label(path)} allows at most ${schema.maxItems} items`);
    if (schema.uniqueItems === true) {
      for (let index = 0; index < value.length; index += 1) {
        if (value.slice(0, index).some((entry) => equal(entry, value[index]))) {
          errors.push(`${label(path)} contains a duplicate item`);
          break;
        }
      }
    }
    if (schema.items !== undefined && !Array.isArray(schema.items)) {
      value.forEach((entry, index) => errors.push(...validateJsonSchema(schema.items, entry, `${path}[${index}]`)));
    }
  }

  if (isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required.filter((entry): entry is string => typeof entry === 'string') : [];
    for (const key of required) {
      if (!(key in value)) errors.push(`${path}.${key} is required`);
    }
    for (const [key, entry] of Object.entries(value)) {
      if (key in properties) {
        errors.push(...validateJsonSchema(properties[key], entry, `${path}.${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}.${key} is not a recognised field`);
      } else if (isRecord(schema.additionalProperties)) {
        errors.push(...validateJsonSchema(schema.additionalProperties, entry, `${path}.${key}`));
      }
    }
  }

  const allOf = Array.isArray(schema.allOf) ? schema.allOf : [];
  for (const part of allOf) errors.push(...validateJsonSchema(part, value, path));
  const anyOf = Array.isArray(schema.anyOf) ? schema.anyOf : [];
  if (anyOf.length > 0 && !anyOf.some((part) => validateJsonSchema(part, value, path).length === 0)) {
    errors.push(`${label(path)} does not match any allowed shape`);
  }
  const oneOf = Array.isArray(schema.oneOf) ? schema.oneOf : [];
  if (oneOf.length > 0) {
    const matched = oneOf.filter((part) => validateJsonSchema(part, value, path).length === 0).length;
    if (matched !== 1) errors.push(`${label(path)} must match exactly one allowed shape`);
  }
  if (schema.not !== undefined && validateJsonSchema(schema.not, value, path).length === 0) {
    errors.push(`${label(path)} matches a shape it must not match`);
  }
  return errors;
}

export function assertPluginInput(schema: unknown, value: unknown, pluginId: string, actionId: string): void {
  const errors = validateJsonSchema(schema, value);
  if (errors.length === 0) return;
  throw new XuemintError('PLUGIN_INPUT_INVALID', `The "${actionId}" input for ${pluginId} is not valid: ${errors.join('; ')}`, {
    pluginId,
    actionId,
    errors,
  });
}
