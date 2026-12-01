import type { JsonProperty, PluginAction } from './types.js';

export type FieldValue = string | boolean;

export function propertiesOf(action: PluginAction): Record<string, JsonProperty> {
  return action.input?.properties ?? {};
}

export function initialFields(action: PluginAction): Record<string, FieldValue> {
  const fields: Record<string, FieldValue> = {};
  for (const [name, property] of Object.entries(propertiesOf(action))) {
    if (property.type === 'boolean') fields[name] = false;
    else if (property.default !== undefined) fields[name] = String(property.default);
    else fields[name] = '';
  }
  return fields;
}

export function requestInput(action: PluginAction, fields: Record<string, FieldValue>): Record<string, unknown> {
  const required = new Set(action.input?.required ?? []);
  const input: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(propertiesOf(action))) {
    const value = fields[name];
    if (property.type === 'boolean') {
      input[name] = value === true;
      continue;
    }
    if (typeof value !== 'string') continue;
    if (value === '' && !required.has(name)) continue;
    if (property.type === 'number' || property.type === 'integer') {
      input[name] = Number(value);
      continue;
    }
    if (property.type === 'object' || property.type === 'array') {
      input[name] = JSON.parse(value) as unknown;
      continue;
    }
    input[name] = value;
  }
  return input;
}

export function fieldLabel(name: string, property: JsonProperty): string {
  return property.title ?? name;
}
