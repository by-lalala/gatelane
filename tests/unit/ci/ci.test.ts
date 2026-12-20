import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { renderGatelaneWorkflow } from '../../../src/adapters/ci/githubAction';

describe('ci: GitHub Actions workflow rendering', () => {
  const wf = renderGatelaneWorkflow();

  it('is valid YAML with the expected trigger and job', () => {
    const parsed = parseYaml(wf) as any;
    expect(parsed.name).toBe('gatelane-gate');
    expect(parsed.on.pull_request.types).toEqual(['opened', 'synchronize', 'reopened']);
    expect(parsed.jobs.gate['runs-on']).toBe('ubuntu-latest');
    const steps = parsed.jobs.gate.steps;
    expect(steps.some((s: any) => s.uses === 'actions/checkout@v4' && s.with['fetch-depth'] === 0)).toBe(true);
    expect(steps.some((s: any) => s.uses === 'actions/setup-node@v4' && s.with['node-version'] === 20)).toBe(true);
    expect(steps.some((s: any) => s.uses === 'actions/upload-artifact@v4' && s.with.name === 'gate-report')).toBe(true);
  });

  it('contains card resolution, verify, gate pr and npm ci steps', () => {
    expect(wf).toContain('id: card');
    expect(wf).toContain('npx gatelane card id-from-branch');
    expect(wf).toContain('Card:');
    expect(wf).toContain('npx gatelane verify');
    expect(wf).toContain('npx gatelane gate pr --card');
    expect(wf).toContain('--base "origin/${{ github.base_ref }}"');
    expect(wf).toContain('if [ -f package-lock.json ]; then npm ci || true; fi');
    expect(wf).toContain('if: always()');
  });
});
