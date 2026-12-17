import { PASSWORD_RULES, validatePassword } from '@starter/shared';

type Props = {
  password?: string;
};

export function PasswordRules({ password = '' }: Props) {
  const result = password ? validatePassword(password) : null;

  return (
    <ul className="space-y-1 text-xs text-muted-foreground">
      {PASSWORD_RULES.map((rule) => (
        <li key={rule}>• {rule}</li>
      ))}
      {password.length > 0 && result && !result.ok && (
        <li className="text-destructive">{result.message}</li>
      )}
    </ul>
  );
}
