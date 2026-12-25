export interface NewPasswordProblem {
  field: 'password' | 'repeat';
  text: string;
}

/** The server checks the same rules again. */
export const newPasswordProblem = (password: string, repeat: string): NewPasswordProblem | null => {
  if (password.length < 12) return { field: 'password', text: 'Use at least 12 characters.' };
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return { field: 'password', text: 'Use an upper case letter, a lower case letter and a number.' };
  }
  if (password !== repeat) return { field: 'repeat', text: 'The two passwords are different.' };
  return null;
};
