// A browser can fill a field before hydration or without an input event.
// Read the same field it filled, without adding names to a GET form.
export function formFieldValue(form: HTMLFormElement, field: "email" | "username" | "current-password" | "given-name"): string {
  return form.querySelector<HTMLInputElement>(`input[autocomplete="${field}"]`)?.value ?? "";
}
