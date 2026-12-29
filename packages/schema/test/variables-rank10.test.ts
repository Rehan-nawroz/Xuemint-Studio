import { describe, expect, it } from 'vitest';
import {
  applyBatchVariables,
  parseBatchRows,
  parseProject,
  parseVariableBatchRows,
  ProjectVariableSchema,
  resolveVariableValues,
  variableTableProblem,
  variablesPayloadProblem,
  type ProjectVariable,
} from '../src/index.js';

const base = {
  schemaVersion: 4,
  id: 'prj_vars1234',
  name: 'Variables',
  width: 640,
  height: 360,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const variables: ProjectVariable[] = [
  { id: 'title', kind: 'string', label: 'Title', default: 'Default Title', role: 'content', portrays: ['subject_name'] },
  { id: 'accent', kind: 'color', label: 'Accent', default: '#6c5ce7', role: 'style' },
  { id: 'size', kind: 'number', label: 'Size', default: 64, minimum: 24, maximum: 120 },
  { id: 'badge', kind: 'boolean', label: 'Badge', default: false },
  { id: 'plan', kind: 'enum', label: 'Plan', default: 'pro', options: ['free', 'pro', 'team'] },
  { id: 'font', kind: 'font', label: 'Font', default: 'Inter' },
  { id: 'logo', kind: 'image', label: 'Logo', default: 'assets/logo.svg' },
  { id: 'name', kind: 'string', label: 'Name' },
];

function projectWithVariables() {
  return parseProject({
    ...base,
    variables,
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_inst', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Default' } }] },
      { id: 'trk_cap', kind: 'caption', clips: [{ id: 'clp_cap', start: 0, duration: 2, text: { value: 'Hello {{name}} — {{title}}' } }] },
    ],
    compositions: [
      {
        id: 'cmp_title',
        name: 'Title',
        tracks: [{ id: 'trk_t', kind: 'caption', clips: [{ id: 'clp_title', start: 0, duration: 2, text: { value: 'Title' } }] }],
      },
    ],
    templates: [
      {
        id: 'tpl_title',
        name: 'Title',
        compId: 'cmp_title',
        properties: [
          { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Title' },
          { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
        ],
      },
    ],
  });
}

describe('rank 10 declared variables', () => {
  it('parses all seven variable kinds with metadata and rejects inconsistent declarations', () => {
    for (const variable of variables) expect(ProjectVariableSchema.parse(variable)).toMatchObject({ id: variable.id, kind: variable.kind });
    expect(variableTableProblem(variables)).toBeNull();
    expect(variableTableProblem([...variables, variables[0]!])).toMatch(/more than once/);

    expect(() => ProjectVariableSchema.parse({ id: 'mode', kind: 'enum', label: 'Mode' })).toThrow(/needs options/);
    expect(() => ProjectVariableSchema.parse({ id: 'mode', kind: 'enum', options: ['a', 'b'], default: 'c' })).toThrow(/one of/);
    expect(() => ProjectVariableSchema.parse({ id: 'title', kind: 'string', options: ['a'] })).toThrow(/only have options/);
    expect(() => ProjectVariableSchema.parse({ id: 'size', kind: 'string', minimum: 1 })).toThrow(/only have a minimum/);
    expect(() => ProjectVariableSchema.parse({ id: 'size', kind: 'number', minimum: 10, maximum: 5 })).toThrow(/minimum is above/);
    expect(() => ProjectVariableSchema.parse({ id: 'size', kind: 'number', minimum: 10, default: 5 })).toThrow(/at least 10/);
    expect(() => ProjectVariableSchema.parse({ id: 'accent', kind: 'color', default: 'red' })).toThrow(/colour/);
    expect(() => ProjectVariableSchema.parse({ id: 'badge', kind: 'boolean', default: 'yes' })).toThrow(/true or false/);
    expect(() => ProjectVariableSchema.parse({ id: '1bad', kind: 'string' })).toThrow(/Variable ids/);
  });

  it('keeps projects without variables backward compatible and rejects duplicate variable tables', () => {
    const plain = parseProject({ ...base, tracks: [] });
    expect(plain.variables).toBeUndefined();
    expect(() => parseProject({ ...base, variables: [variables[0]!, variables[0]!], tracks: [] })).toThrow(/more than once/);
    const declared = projectWithVariables();
    expect(declared.variables?.map((variable) => variable.id)).toEqual(variables.map((variable) => variable.id));
  });

  it('validates rows against declarations, fills defaults and reports unknown keys', () => {
    const project = projectWithVariables();
    const result = applyBatchVariables(project, {
      title: 'Ada',
      accent: '#ff4d67',
      size: 80,
      badge: true,
      plan: 'team',
      font: 'Roboto',
      logo: 'assets/ada.png',
      name: 'Ada',
    });
    expect(result.unknown).toEqual([]);
    expect(result.project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Ada', size: 80 });
    expect(result.project.tracks[1]!.clips[0]!.text!.value).toBe('Hello Ada — Ada');

    const defaults = applyBatchVariables(project, { name: 'Grace' });
    expect(defaults.unknown).toEqual([]);
    expect(defaults.project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Default Title', size: 64 });
    expect(defaults.project.tracks[1]!.clips[0]!.text!.value).toBe('Hello Grace — Default Title');

    const extra = applyBatchVariables(project, { name: 'Ada', undeclared: 1 });
    expect(extra.unknown).toEqual(['undeclared']);
    expect(() => applyBatchVariables(project, { name: 'Ada', undeclared: 1 }, { strict: true })).toThrow(/not declared/);
    expect(() => applyBatchVariables(project, { name: 'Ada', plan: 'enterprise' })).toThrow(/one of/);
    expect(() => applyBatchVariables(project, { name: 'Ada', accent: 'red' })).toThrow(/colour/);
    expect(() => applyBatchVariables(project, { name: 'Ada', size: 5 })).toThrow(/at least 24/);
    expect(() => applyBatchVariables(project, { name: 'Ada', badge: 'yes' })).toThrow(/true or false/);
    expect(() => applyBatchVariables(project, { name: 'Ada', font: '' })).toThrow(/font family/);
    expect(() => applyBatchVariables(project, { name: 'Ada', logo: 42 })).toThrow(/image path/);
    expect(() => applyBatchVariables(project, { name: 42 })).toThrow(/must be text/);
  });

  it('resolves variable values directly and validates cloud payloads', () => {
    const resolved = resolveVariableValues(variables, { name: 'Ada', plan: 'free' });
    expect(resolved.values).toMatchObject({ title: 'Default Title', accent: '#6c5ce7', size: 64, badge: false, plan: 'free', name: 'Ada' });
    expect(resolved.unknown).toEqual([]);
    expect(resolveVariableValues(variables, { name: 'Ada', extra: true }).unknown).toEqual(['extra']);

    expect(variablesPayloadProblem({ title: 'Ada', nested: { list: [1, true, null] } })).toBeNull();
    expect(variablesPayloadProblem([])).toMatch(/JSON object/);
    expect(variablesPayloadProblem({ count: Number.NaN })).toMatch(/finite number/);
    expect(variablesPayloadProblem({ count: 1n })).toMatch(/JSON value/);
    expect(variablesPayloadProblem({ fn: () => 1 })).toMatch(/JSON value/);
    expect(variablesPayloadProblem({ missing: undefined })).toMatch(/JSON value/);
    expect(variablesPayloadProblem({ blob: 'x'.repeat(200) }, { maxBytes: 100 })).toMatch(/at most 100 bytes/);
  });

  it('parses JSONL rows and cloud batch files', () => {
    expect(parseBatchRows('{"name":"Ada"}\n\n{"name":"Grace"}\n')).toEqual([{ name: 'Ada' }, { name: 'Grace' }]);
    expect(() => parseBatchRows('{"name":"Ada"}\nnot json\n')).toThrow(/line 2/);

    const rows = parseVariableBatchRows(
      [
        '{"outputKey":"renders/ada.mp4","variables":{"title":"Ada"},"executionName":"ada-run"}',
        '',
        '{"outputKey":"renders/lin.mp4"}',
      ].join('\n'),
      'batch.jsonl',
    );
    expect(rows).toEqual([
      { outputKey: 'renders/ada.mp4', variables: { title: 'Ada' }, executionName: 'ada-run' },
      { outputKey: 'renders/lin.mp4' },
    ]);
    expect(() => parseVariableBatchRows('{"outputKey":"a.mp4"}\n{"outputKey":"a.mp4"}')).toThrow(/repeats outputKey/);
    expect(() => parseVariableBatchRows('{"variables":{}}')).toThrow(/outputKey/);
    expect(() => parseVariableBatchRows('{"outputKey":"a.mp4","extra":1}')).toThrow(/unknown field/);
    expect(() => parseVariableBatchRows('{"outputKey":"a.mp4","variables":[]}')).toThrow(/invalid variables/);
    expect(() => parseVariableBatchRows('\n')).toThrow(/zero rows/);
  });
});
