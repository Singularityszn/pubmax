import * as React from "react";

export type FieldInputProps = React.InputHTMLAttributes<HTMLInputElement>;
export type FieldSelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

export const FieldInput = React.forwardRef<HTMLInputElement, FieldInputProps>(
  ({ className = "", ...props }, ref) => (
    <input ref={ref} className={`uiField ${className}`.trim()} {...props} />
  ),
);
FieldInput.displayName = "FieldInput";

export const FieldSelect = React.forwardRef<HTMLSelectElement, FieldSelectProps>(
  ({ className = "", ...props }, ref) => (
    <select ref={ref} className={`uiField ${className}`.trim()} {...props} />
  ),
);
FieldSelect.displayName = "FieldSelect";
