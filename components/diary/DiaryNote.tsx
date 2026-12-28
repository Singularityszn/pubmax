import { useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { clampDiaryReviewInput, diaryReviewLength, MAX_DIARY_REVIEW } from "@/lib/diary";

export function DiaryNote({ value, onChange }: { value: string; onChange: (note: string) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const adding = useRef(false);
  useLayoutEffect(() => {
    if (!adding.current) return;
    adding.current = false;
    field.current?.focus();
    field.current?.setSelectionRange(value.length, value.length);
  }, [value]);
  const prefix = value.trim() ? "\nDish: " : "Dish: ";
  const remaining = MAX_DIARY_REVIEW - diaryReviewLength(value);
  return (
    <div>
      <label className="visitReportNoteWrap">
        <span>One short line</span>
        <textarea
          ref={field}
          className="visitReportNote"
          value={value}
          onChange={(event) => onChange(clampDiaryReviewInput(event.target.value))}
          rows={3}
          placeholder="What do you want to remember about it?"
        />
        <small>{remaining} characters left. Add #tags to find this visit later.</small>
      </label>
      <Button type="button" size="sm" variant="secondary" disabled={remaining <= prefix.length}
        onClick={() => {
          adding.current = true;
          onChange(value + prefix);
        }}>
        Add a favourite dish
      </Button>
    </div>
  );
}
