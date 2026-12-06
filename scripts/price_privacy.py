"""Remove personal text and venue contacts from imported and published price records."""

import re

EMAIL_RE = re.compile(
    r"[\w.+%-]+@[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\."
    r"(?!jpg\b|jpeg\b|png\b|webp\b|svg\b)[A-Za-z]{2,}\b(?![\w-]|\.[A-Za-z0-9-])",
    re.IGNORECASE,
)
UK_PHONE_RE = re.compile(r"(?<![\w£])(?:\+44\s?(?:\(0\)\s?)?|\(?0)\d(?:[\s()-]?\d){8,9}(?!\d)")
SENTENCE_END_RE = re.compile(r"(?<=[.!?])\s+")
FREE_TEXT_FIELDS = {"comment", "note", "notes", "description", "data_quality_notes"}


def without_contacts(text: str) -> str:
    if UK_PHONE_RE.search(text):
        sentences = SENTENCE_END_RE.split(text)
        text = " ".join(sentence for sentence in sentences if not UK_PHONE_RE.search(sentence))
    return EMAIL_RE.sub("", text)


def web_link(value: str) -> str:
    return value if re.match(r"https?://", value.strip(), re.IGNORECASE) else ""


def sanitize_record(record: dict[str, str]) -> dict[str, str]:
    if re.search(r"drinker\s*:", record.get("comment", ""), re.IGNORECASE):
        record["comment"] = ""
    return {
        field: without_contacts(value)
        if field in FREE_TEXT_FIELDS and isinstance(value, str)
        else web_link(value)
        if field == "booking_link" and isinstance(value, str)
        else value
        for field, value in record.items()
    }
