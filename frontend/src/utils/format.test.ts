import { describe, expect, it } from 'vitest';
import { downloadProgress, formatSize, plural, timeLeftFor } from './format';

const HOUR = 60 * 60 * 1000;
const uploadedAt = '2026-01-10T12:00:00.000Z';
const uploaded = new Date(uploadedAt).getTime();

describe('formatSize', () => {
  it('picks the unit that reads best', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(1023)).toBe('1023 B');
    expect(formatSize(1024)).toBe('1.0 KB');
    expect(formatSize(1024 * 1024 - 1)).toBe('1.0 MB');
    expect(formatSize(20 * 1024 * 1024)).toBe('20.0 MB');
    expect(formatSize(3 * 1024 ** 4)).toBe('3072.0 GB');
  });
});

describe('timeLeftFor', () => {
  it('counts down from 24 hours, never rounding up', () => {
    expect(timeLeftFor(uploadedAt, uploaded)).toEqual({ text: '24 h left', isEndingSoon: false });
    expect(timeLeftFor(uploadedAt, uploaded + 1).text).toBe('23 h left');
    expect(timeLeftFor(uploadedAt, uploaded + 12 * HOUR).text).toBe('12 h left');
  });

  it('switches to minutes in the last hour and warns in the last two', () => {
    expect(timeLeftFor(uploadedAt, uploaded + 22.5 * HOUR)).toMatchObject({ text: '1 h left', isEndingSoon: true });
    expect(timeLeftFor(uploadedAt, uploaded + 23.5 * HOUR).text).toBe('30 min left');
    expect(timeLeftFor(uploadedAt, uploaded + 24 * HOUR - 1000).text).toBe('1 min left');
  });

  it('stops at zero, and copes with a computer clock that runs behind the server', () => {
    expect(timeLeftFor(uploadedAt, uploaded + 30 * HOUR)).toMatchObject({ text: 'Time is up', isEndingSoon: true });
    expect(timeLeftFor(uploadedAt, uploaded - HOUR)).toMatchObject({ text: '24 h left', isEndingSoon: false });
  });
});

describe('plural', () => {
  it('adds an s except for one', () => {
    expect([plural(0, 'file'), plural(1, 'file'), plural(2, 'file')]).toEqual(['0 files', '1 file', '2 files']);
  });
});

describe('downloadProgress', () => {
  it('names the step the person is waiting for', () => {
    expect([null, 0, 99, 100].map(downloadProgress)).toEqual(['Checking…', 'Downloading 0%', 'Downloading 99%', 'Finishing…']);
  });
});
