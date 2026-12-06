import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

const raw = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');

describe('CI 工作流 YAML', () => {
  it('能被 YAML 解析且结构完整', () => {
    const doc = parse(raw);
    expect(doc).toBeTypeOf('object');
    expect(doc.jobs).toBeTypeOf('object');
    const job = doc.jobs['build-test-ship'];
    expect(job).toBeTruthy();
    expect(job['runs-on']).toBe('ubuntu-latest');
    expect(Array.isArray(job.steps)).toBe(true);
    expect(job.steps.length).toBeGreaterThanOrEqual(12);
  });

  it('每个步骤要么 uses 要么 run，不出现空步骤', () => {
    const doc = parse(raw);
    for (const step of doc.jobs['build-test-ship'].steps) {
      expect(Boolean(step.uses) || Boolean(step.run)).toBe(true);
    }
  });

  it('所有 run 步骤都有非空脚本', () => {
    const doc = parse(raw);
    for (const step of doc.jobs['build-test-ship'].steps) {
      if (step.run) expect(step.run.trim().length).toBeGreaterThan(0);
    }
  });

  it('关键闸门步骤没有被 continue-on-error 放过', () => {
    const doc = parse(raw);
    for (const step of doc.jobs['build-test-ship'].steps) {
      expect(step['continue-on-error']).not.toBe(true);
    }
  });

  it('上传证据步骤在失败时也执行', () => {
    const doc = parse(raw);
    const upload = doc.jobs['build-test-ship'].steps.find((s: { uses?: string }) =>
      String(s.uses ?? '').includes('upload-artifact'),
    );
    expect(upload).toBeTruthy();
    expect(upload.if).toBe('always()');
  });
});
