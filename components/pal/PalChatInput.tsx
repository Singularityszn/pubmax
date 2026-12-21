"use client";

import { useState, type ChangeEvent } from "react";
import { useMessageInputSize } from "@/components/messages/useMessageInputSize";
import { usePhoneLayout } from "@/lib/usePhoneLayout";

type Props = {
  id: string;
  value: string;
  disabled: boolean;
  canSend: boolean;
  onChange: (value: string) => void;
};

export default function PalChatInput({ id, value, disabled, canSend, onChange }: Props) {
  const phone = usePhoneLayout();
  // Keep the focused field mounted when rotation changes the layout.
  const [editingOnPhone, setEditingOnPhone] = useState<boolean | null>(null);
  const resize = useMessageInputSize(value);
  const field = {
    id,
    className: "palChatInput",
    value,
    disabled,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.currentTarget.value),
    onFocus: () => setEditingOnPhone(phone),
    onBlur: () => setEditingOnPhone(null),
    placeholder: "Quiet-ish near Bank, not pricey",
    maxLength: 500,
    enterKeyHint: "send" as const,
    autoComplete: "off",
  };
  if (!(editingOnPhone ?? phone)) return <input {...field} />;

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
