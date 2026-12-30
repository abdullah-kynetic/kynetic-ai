import { describe, expect, it } from 'vitest';
import { noteTag, parseNote, parseTasks } from '../../src/server/archive/parse';

// Offline, pure-function tests with synthetic archive text (KOS-205). No I/O, no network.
const note = (over: { title?: string; meta?: string; body?: string } = {}) =>
  [
    over.title ?? '# REF: Synthetic note',
    '',
    over.meta ?? '_Twenty note `abc123`, created 2026-01-02, updated 2026-01-05_',
    '',
    over.body ?? 'Body line one.\nBody line two.'
  ].join('\n');

describe('parseNote', () => {
  it('parses a well-formed note, including CRLF input', () => {
    const n = parseNote(note().replace(/\n/g, '\r\n'));
    expect(n).toMatchObject({
      twentyId: 'abc123',
      title: 'REF: Synthetic note',
      tag: 'ref',
      superseded: false,
      createdOn: '2026-01-02',
      updatedOn: '2026-01-05',
      body: 'Body line one.\nBody line two.'
    });
  });

  it('treats the updated date as optional and detects superseded titles', () => {
    const n = parseNote(
      note({
        title: '# D-001 SUPERSEDED: old rule',
        meta: '_Twenty note `0f`, created 2026-02-03_'
      })
    );
    expect(n.updatedOn).toBeNull();
    expect(n.superseded).toBe(true);
    expect(n.tag).toBe('decision');
  });

  it.each([
    ['empty file', ''],
    ['no title line', 'just text\n_Twenty note `ab`, created 2026-01-02_'],
    ['title but no metadata', '# Title only\n\nbody'],
    ['metadata with bad date', '# T\n_Twenty note `ab`, created 2026-1-2_'],
    ['metadata with non-hex id', '# T\n_Twenty note `zz`, created 2026-01-02_']
  ])('throws on malformed note: %s', (_n, md) => {
    expect(() => parseNote(md)).toThrow();
  });
});

describe('noteTag', () => {
  it.each([
    ['D-12: pick a thing', 'decision'],
    ['REF: SOURCE x', 'ref'],
    ['no colon here', 'general'],
    ['PORTAL DEMO CLIENT 02: x', 'portal-demo-client'],
    ['', 'general']
  ])('%s -> %s', (title, tag) => expect(noteTag(title)).toBe(tag));
});

const tasksMd = (blocks: string) => `# Tasks\n\n${blocks}`;

describe('parseTasks', () => {
  it('parses status sections, priority, step and due dates', () => {
    const md = tasksMd(
      [
        '## TODO (1)',
        '### [P1] [Step 2] Do the thing',
        '_`a1`, created 2026-03-01, due 2026-04-01_',
        'details',
        '## DONE (1)',
        '### Plain task',
        '_`b2`, created 2026-03-02, due none_'
      ].join('\n')
    );
    const t = parseTasks(md);
    expect(t).toHaveLength(2);
    expect(t[0]).toMatchObject({
      twentyId: 'a1',
      title: 'Do the thing',
      status: 'TODO',
      priority: 'P1',
      step: 2,
      dueOn: '2026-04-01',
      body: 'details'
    });
    expect(t[1]).toMatchObject({
      status: 'DONE',
      priority: null,
      step: null,
      dueOn: null
    });
  });

  it('returns nothing for empty input or headings before any status section', () => {
    expect(parseTasks('')).toEqual([]);
    expect(parseTasks('### Orphan\n_`a1`, created 2026-03-01, due none_')).toEqual([]);
  });

  it('throws when a task has no metadata line', () => {
    expect(() => parseTasks(tasksMd('## TODO (1)\n### No meta\nbody'))).toThrow(/no metadata/);
  });

  it('keeps unknown ## headings as body text rather than sections', () => {
    const t = parseTasks(
      tasksMd(
        '## TODO (1)\n### T\n_`a1`, created 2026-03-01, due none_\n## Historical body\nold text'
      )
    );
    expect(t).toHaveLength(1);
    expect(t[0]!.body).toContain('old text');
  });
});
