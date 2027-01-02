import "./chooseAreaSheet.css";

export function AreaSheetWait({ children }: { children: string }) {
  return <div className="areaSheetWait" role="status">{children}</div>;
}
