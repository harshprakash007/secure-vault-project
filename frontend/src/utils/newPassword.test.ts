import { describe, expect, it } from 'vitest';
import { newPasswordProblem } from './newPassword';

describe('a new password', () => {
  it('names the field that has to change', () => {
    expect(newPasswordProblem('Short1', 'Short1')?.field).toBe('password');
    for (const weak of ['correcthorse12', 'CORRECTHORSE12', 'CorrectHorseBattery']) {
      expect(newPasswordProblem(weak, weak)?.field, weak).toBe('password');
    }
    expect(newPasswordProblem('CorrectHorse12', 'CorrectHorse13')?.field).toBe('repeat');
    expect(newPasswordProblem('CorrectHorse12', 'CorrectHorse12')).toBeNull();
  });
});
