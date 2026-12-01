/** End to end on the synthetic fixture: query -> search -> snap -> route -> table. */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { FIXTURE_DIR } from './helpers';

const web = join(import.meta.dirname, '..');
const run = (query: string, ...more: string[]) =>
  promisify(execFile)(
    process.execPath,
    ['--import', 'tsx', 'scripts/cli.ts', query, ...more, `--data=${FIXTURE_DIR}`],
    { cwd: web },
  );

describe('cli', () => {
  it('prints errands and the Dijkstra time for an address', async () => {
    const { stdout } = await run('10 Alpha Street #2');
    expect(stdout).toContain('10 Alpha St [address] on Alpha St');
    expect(stdout).toContain('Test Grocery');
    expect(stdout).toContain('none within 20 min');
    expect(stdout).toMatch(/Dijkstra: \d+\.\d ms/);
  }, 20_000);

  it('resolves a place name', async () => {
    const { stdout } = await run('Test Tower');
    expect(stdout).toContain('The Test Tower [place]');
  }, 20_000);

  it('prints minutes and climb both ways between two points', async () => {
    const { stdout } = await run('10 Alpha Street #2', '--to', 'Test Tower');
    expect(stdout).toContain('A: 10 Alpha St');
    expect(stdout).toContain('B: The Test Tower');
    expect(stdout).toMatch(/A to B.*\n.*B to A/s);
    expect(stdout).toContain('flat seconds');
    expect(stdout).toContain('climb m');
  }, 20_000);

  it('fails with a message when nothing matches', async () => {
    await expect(run('Nowhere At All')).rejects.toMatchObject({
      stderr: expect.stringContaining('no result'),
    });
  }, 20_000);
});
