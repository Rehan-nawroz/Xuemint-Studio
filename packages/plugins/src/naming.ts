/** A stable, lower_snake_case tool name for one plugin action. */
export function pluginToolName(pluginId: string, actionId: string): string {
  const clean = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  return `plugin_${clean(pluginId)}_${clean(actionId)}`;
}

function typeOf(schema: unknown): string {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return 'value';
  const record = schema as Record<string, unknown>;
  if (typeof record.type === 'string') return record.type;
  if (Array.isArray(record.enum)) return 'choice';
  if ('const' in record) return 'fixed value';
  return 'value';
}

/** A one-line description of the input fields a person or model has to provide. */
export function describePluginInput(schema: unknown): string {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return '';
  const record = schema as Record<string, unknown>;
  if (typeof record.properties !== 'object' || record.properties === null) return '';
  const properties = record.properties as Record<string, unknown>;
  const required = new Set(Array.isArray(record.required) ? record.required.filter((entry): entry is string => typeof entry === 'string') : []);
  const fields = Object.entries(properties)
    .slice(0, 8)
    .map(([name, value]) => `${name} (${typeOf(value)}${required.has(name) ? ', required' : ''})`);
  if (fields.length === 0) return '';
  return `Input: ${fields.join(', ')}.`;
}
