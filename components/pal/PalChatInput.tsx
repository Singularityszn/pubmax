"use client";

import { useState, type ChangeEvent } from "react";
import { useMessageInputSize } from "@/components/messages/useMessageInputSize";
import { PAL_ASK_LIMIT } from "@/lib/palNightAsk";
import { usePhoneLayout } from "@/lib/usePhoneLayout";

type Props = {
  id: string;
  value: string;
  disabled: boolean;
  canSend: boolean;
  multiline: boolean;
  onChange: (value: string) => void;
};

export default function PalChatInput({ id, value, disabled, canSend, multiline, onChange }: Props) {
  const multilineLayout = usePhoneLayout() || multiline;
  // Keep the focused field mounted when rotation changes the layout.
  const [editingMultiline, setEditingMultiline] = useState<boolean | null>(null);
  const resize = useMessageInputSize(value);
  const field = {
    id,
    className: "palChatInput",
    value,
    disabled,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.currentTarget.value),
    onFocus: () => setEditingMultiline(multilineLayout),
    onBlur: () => setEditingMultiline(null),
    placeholder: "Quiet-ish near Bank, not pricey",
    maxLength: PAL_ASK_LIMIT,
    enterKeyHint: "send" as const,
    autoComplete: "off",
  };
  if (!(editingMultiline ?? multilineLayout)) return <input {...field} />;

  return (
    <textarea
      {...field}
      ref={resize}
      rows={1}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.shiftKey) return;
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        if (canSend) event.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
