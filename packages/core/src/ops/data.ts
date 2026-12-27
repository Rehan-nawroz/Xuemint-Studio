import {
  DATA_SERIES_MAX,
  DATA_VALUES_MAX,
  DataSeriesSchema,
  XuemintError,
  dataTableProblem,
  type DataSeries,
  type Project,
} from '@xuemint/schema';
import { z } from 'zod';
import { assertLinksValid } from './lookup.js';
import { defineOp } from './registry.js';

export const dataSetArgs = z
  .object({
    key: z.string().min(1).max(64).describe('Name of the series; data-driven links read it with source kind "data" and this key.'),
    values: z
      .array(z.number().finite().min(-10000).max(10000))
      .min(1)
      .max(DATA_VALUES_MAX)
      .describe('Numbers the data source steps through, one per hold interval.'),
  })
  .strict();

export type DataSetArgs = z.infer<typeof dataSetArgs>;

/**
 * Store or replace a named numeric series on the project so data-driven links (source kind
 * "data") can step through it in the Stage preview and the renderer. Keys are unique and sorted.
 */
export const dataSet = defineOp<DataSetArgs>({
  name: 'data.set',
  description:
    'Store or replace a named numeric series on the project for data-driven links (source kind "data": steps through the values every hold seconds, looping or holding the last value). Keys are unique; at most 32 series of up to 512 values.',
  schema: dataSetArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const parsed = DataSeriesSchema.safeParse({ key: args.key, values: args.values });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid data series: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
        key: args.key,
        issues: parsed.error.issues,
      });
    }
    const others = project.data.filter((series) => series.key !== args.key);
    if (others.length >= DATA_SERIES_MAX) {
      throw new XuemintError('INVALID_ARGS', `This project already holds the maximum of ${DATA_SERIES_MAX} data series.`, {
        data: project.data.length,
      });
    }
    const data: DataSeries[] = [...others, parsed.data].sort((a, b) => a.key.localeCompare(b.key));
    const next: Project = { ...project, data };
    const problem = dataTableProblem(next);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem);
    return next;
  },
});

export const dataRemoveArgs = z.object({ key: z.string().min(1).describe('The data series key to remove.') }).strict();

export type DataRemoveArgs = z.infer<typeof dataRemoveArgs>;

/** Remove one data series; refused while a data link still reads that key. */
export const dataRemove = defineOp<DataRemoveArgs>({
  name: 'data.remove',
  description: 'Remove a named data series from the project; refused while a link reads that key.',
  schema: dataRemoveArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    if (!project.data.some((series) => series.key === args.key)) {
      throw new XuemintError('DATA_NOT_FOUND', `Data series "${args.key}" is not in this project.`, { key: args.key });
    }
    const readers = project.links.filter((link) => link.source.kind === 'data' && link.source.key === args.key);
    if (readers.length > 0) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Data series "${args.key}" is read by ${readers.length} link(s) (${readers.map((link) => link.id).join(', ')}); remove or update the link first.`,
        { key: args.key, links: readers.map((link) => link.id) },
      );
    }
    const next: Project = { ...project, data: project.data.filter((series) => series.key !== args.key) };
    assertLinksValid(next);
    return next;
  },
});
