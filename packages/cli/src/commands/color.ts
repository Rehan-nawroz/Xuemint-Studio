import { COLOR_OUTPUTS, COLOR_SPACES, describeColor } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `color` sets the managed colour settings (working space, output space, float, HDR metadata) or shows them. */
export async function colorCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'show') {
    const project = store.read();
    const color = project.color;
    const lines = [
      `color: ${describeColor(color)}`,
      `working ${color.workingSpace} · output ${color.output} · float ${color.float ? 'on' : 'off'}`,
      `hdr: maxCll ${color.hdr.maxCll} maxFall ${color.hdr.maxFall} mastering ${color.hdr.masteringDisplay}`,
    ];
    return { project, note: '', raw: lines.join('\n') };
  }
  const args: Record<string, unknown> = {};
  const working = value(parsed, 'working');
  if (working !== undefined) {
    if (!(COLOR_SPACES as readonly string[]).includes(working)) {
      throw new UsageError(`--working must be one of ${COLOR_SPACES.join(', ')}, not "${working}"`);
    }
    args.workingSpace = working;
  }
  const output = value(parsed, 'output');
  if (output !== undefined) {
    if (!(COLOR_OUTPUTS as readonly string[]).includes(output)) {
      throw new UsageError(`--output must be one of ${COLOR_OUTPUTS.join(', ')}, not "${output}"`);
    }
    args.output = output;
  }
  if (parsed.switches.has('float')) args.float = true;
  else if (parsed.switches.has('no-float')) args.float = false;
  const hdr: Record<string, unknown> = {};
  if (value(parsed, 'max-cll') !== undefined) hdr.maxCll = number(parsed, 'max-cll');
  if (value(parsed, 'max-fall') !== undefined) hdr.maxFall = number(parsed, 'max-fall');
  const mastering = value(parsed, 'mastering');
  if (mastering !== undefined) hdr.masteringDisplay = mastering;
  if (Object.keys(hdr).length > 0) args.hdr = hdr;
  if (Object.keys(args).length === 0) {
    throw new UsageError(
      'color needs --working <srgb|rec709|rec2020|p3|acescg>, --output <srgb|rec709|rec2020|p3|hdr10|hlg>, --float|--no-float, --max-cll, --max-fall, --mastering, or show',
    );
  }
  const result = await store.apply({ author, ops: [{ op: 'project.update', args: { color: args } }] });
  return { project: result.project, note: `Colour: ${describeColor(result.project.color)}.` };
}
