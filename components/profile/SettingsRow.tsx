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
        <div className="settingsRowText">
          <h3 className="settingsRowTitle">{title}</h3>
          <span className="settingsRowDetail">{detail}</span>
        </div>
      </summary>
      <div className="settingsRowBody">{children}</div>
    </details>
  );
}
