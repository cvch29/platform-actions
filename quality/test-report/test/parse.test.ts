import { describe, expect, it } from 'vitest';

import { parseCoverage, parseJUnit, pct } from '../src/parse.js';

const JUNIT = `<?xml version="1.0"?>
<testsuites>
  <testsuite name="OrdersTest" tests="4">
    <testcase classname="com.x.OrdersTest" name="ok" time="0.5"/>
    <testcase classname="com.x.OrdersTest" name="ko" time="1.0"><failure message="expected 1 but was 2">stack</failure></testcase>
    <testcase classname="com.x.OrdersTest" name="boom" time="0.1"><error>NPE
at x</error></testcase>
    <testcase classname="com.x.OrdersTest" name="skip"><skipped/></testcase>
  </testsuite>
</testsuites>`;

describe('test-report', () => {
  it('JUnit', () => {
    const t = parseJUnit(JUNIT);
    expect(t).toMatchObject({ total: 4, failed: 2, skipped: 1 });
    expect(t.time).toBeCloseTo(1.6);
    expect(t.failures[0]).toMatchObject({ name: 'com.x.OrdersTest.ko', message: 'expected 1 but was 2' });
    expect(t.failures[1]!.message).toBe('NPE');
    expect(parseJUnit('<testsuite name="s"><testcase name="a"/></testsuite>').total).toBe(1);
  });

  it('JaCoCo y Cobertura', () => {
    const jacoco =
      '<report name="x"><counter type="INSTRUCTION" missed="1" covered="1"/><counter type="LINE" missed="20" covered="80"/></report>';
    expect(pct(parseCoverage(jacoco)!)).toBe(80);
    expect(parseCoverage('<coverage lines-covered="3" lines-valid="4" line-rate="0.75"/>')).toEqual({
      covered: 3,
      total: 4,
    });
  });

  it('lcov y Go', () => {
    expect(parseCoverage('TN:\nSF:a.ts\nLF:10\nLH:7\nend_of_record\nSF:b.ts\nLF:10\nLH:3\n')).toEqual({
      covered: 10,
      total: 20,
    });
    const go = 'mode: set\nx/a.go:1.1,3.2 2 1\nx/a.go:4.1,6.2 3 0\nx/a.go:4.1,6.2 3 1\nx/b.go:1.1,2.2 5 0\n';
    expect(parseCoverage(go)).toEqual({ covered: 5, total: 10 });
    expect(parseCoverage('hola')).toBeNull();
  });
});
