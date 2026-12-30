import type { ReactNode } from "react";

import "./settingsRow.css";

/** One line on the settings list. The contents stay mounted, so a link can open them. */
export default function SettingsRow({
  id,
  title,
  detail,
  children,
}: {
  id: string;
  title: string;
  detail: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <details className="settingsRow" id={id}>
      <summary>
        <span className="settingsRowText">
          <span className="settingsRowTitle">{title}</span>
          <span className="settingsRowDetail">{detail}</span>
        </span>
      </summary>
      <div className="settingsRowBody">{children}</div>
    </details>
  );
}
