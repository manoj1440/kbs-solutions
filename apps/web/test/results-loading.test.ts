import { describe, expect, it } from 'vitest';

import { changesResultsOnly } from '@/lib/results-loading';

describe('F-827 which navigations show skeletons in place', () => {
  it.each([
    ['/admin/leads?q=asha', '/admin/leads', true], // first filter
    ['/admin/leads?q=asha&page=2', '/admin/leads?q=asha', true], // next page
    ['/admin/leads', '/admin/leads?q=asha', true], // reset
    ['/admin/leads?q=asha', '/admin/leads?q=asha', false], // same filter again: nothing new is coming
    ['/admin/leads?q=asha%20rao', '/admin/leads?q=asha+rao', false], // the same filter, written differently
    ['/admin/leads/123', '/admin/leads?q=asha', false], // another page has its own loading screen
    ['/admin/leads?q=a', '/admin', false],
  ])('%s from %s → %s', (target, current, expected) => expect(changesResultsOnly(target, current)).toBe(expected));
});
