import { useState } from "react";
import type { SessionUser } from "../lib/authClient";
import AuditTrail from "./AuditTrail";
import UsersManager from "./UsersManager";

interface Props {
  user: SessionUser;
}

type Section = "users" | "audit";

/** Admin-only tools. Editing the words themselves is on the Words page. */
function AdminPage({ user }: Props) {
  const [section, setSection] = useState<Section>("users");

  return (
    <div className="admin-page">
      <div className="quiz-difficulty-select" role="tablist" aria-label="Admin section">
        {(
          [
            ["users", "Users"],
            ["audit", "Audit trail"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={section === value}
            className={`quiz-difficulty-btn${section === value ? " quiz-difficulty-btn-active" : ""}`}
            onClick={() => setSection(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {section === "users" && <UsersManager currentUser={user} />}
      {section === "audit" && <AuditTrail />}
    </div>
  );
}

export default AdminPage;
