import type { NewPasswordProblem } from '../utils/newPassword';
import Field from './Field';

interface NewPasswordFieldsProps {
  label: string;
  password: string;
  repeat: string;
  problem: NewPasswordProblem | null;
  onPassword: (value: string) => void;
  onRepeat: (value: string) => void;
}

const NewPasswordFields = ({ label, password, repeat, problem, onPassword, onRepeat }: NewPasswordFieldsProps) => (
  <>
    <Field
      label={label}
      type="password"
      autoComplete="new-password"
      hint="At least 12 characters, with upper and lower case letters and a number."
      error={problem?.field === 'password' ? problem.text : undefined}
      value={password}
      onChange={(e) => onPassword(e.target.value)}
      required
    />
    <Field
      label={`${label} again`}
      type="password"
      autoComplete="new-password"
      error={problem?.field === 'repeat' ? problem.text : undefined}
      value={repeat}
      onChange={(e) => onRepeat(e.target.value)}
      required
    />
  </>
);

export default NewPasswordFields;
