import { PASSWORD_RULES } from "../lib/authRules";

interface Props {
  password: string;
  email: string;
}

/**
 * Live checklist of the password rules, ticking each one off as it's met.
 * Rules that compare against the email are left out until there is one.
 */
function PasswordRules({ password, email }: Props) {
  return (
    <ul className="password-rules" aria-label="Password rules">
      {PASSWORD_RULES.filter((rule) => !rule.needsEmail || email.trim()).map((rule) => {
        const met = password.length > 0 && rule.test(password, email);
        return (
          <li key={rule.label} className={met ? "password-rule-met" : undefined}>
            <span aria-hidden="true">{met ? "✓" : "•"}</span> {rule.label}
            <span className="visually-hidden">{met ? " (met)" : " (not met yet)"}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default PasswordRules;
