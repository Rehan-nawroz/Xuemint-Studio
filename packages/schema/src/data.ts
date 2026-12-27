import { z } from 'zod';

/** How many named numeric series one film may carry. */
export const DATA_SERIES_MAX = 32;

/** How many values one series may hold. */
export const DATA_VALUES_MAX = 512;

/** Longest data series key. */
export const DATA_KEY_MAX = 64;

/**
 * One named numeric series (A30): a data-driven value a link can step through over time, e.g.
 * levels from a CSV or a hand-written list. Values are plain numbers; the link's data source
 * picks the value at the current film time.
 */
export const DataSeriesSchema = z
  .object({
    key: z.string().min(1).max(DATA_KEY_MAX),
    values: z.array(z.number().finite().min(-10000).max(10000)).min(1).max(DATA_VALUES_MAX),
  })
  .strict();

export type DataSeries = z.infer<typeof DataSeriesSchema>;

export const DATA_NONE: DataSeries[] = [];

/** Why a project data table cannot stand, or null when it can. */
export function dataTableProblem(project: { data?: readonly DataSeries[] }): string | null {
  const data = project.data ?? [];
  if (data.length > DATA_SERIES_MAX) {
    return `A project may carry at most ${DATA_SERIES_MAX} data series (${data.length} given).`;
  }
  const seen = new Set<string>();
  for (const series of data) {
    if (seen.has(series.key)) return `Data series "${series.key}" is defined more than once; keys are unique.`;
    seen.add(series.key);
    if (series.values.length === 0) return `Data series "${series.key}" has no values.`;
  }
  return null;
}

/** The stored series for a key, or undefined. */
export function dataSeriesFor(project: { data?: readonly DataSeries[] }, key: string): DataSeries | undefined {
  return (project.data ?? []).find((series) => series.key === key);
}
