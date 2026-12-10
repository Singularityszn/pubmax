"use client";

import { Chip } from "@/components/ui/chip";
import { OPEN_CRAWL_TAGS, OPEN_CRAWL_TAG_LABELS, OPEN_CRAWL_TAG_LIMIT, type OpenCrawlTag } from "@/lib/openCrawlTags";
import "./openCrawlTags.css";

export default function OpenCrawlTagPicker({ value, onChange, disabled = false }: {
  value: OpenCrawlTag[];
  onChange: (value: OpenCrawlTag[]) => void;
  disabled?: boolean;
}) {
  return <fieldset className="openCrawlTags" disabled={disabled}>
    <legend>What’s the vibe? Pick up to three.</legend>
    <div className="openCrawlTags__choices">{OPEN_CRAWL_TAGS.map(tag => <Chip variant="category" key={tag}
      aria-pressed={value.includes(tag)} disabled={disabled || (!value.includes(tag) && value.length >= OPEN_CRAWL_TAG_LIMIT)}
      onClick={() => onChange(value.includes(tag) ? value.filter(item => item !== tag) : [...value, tag])}>
      {OPEN_CRAWL_TAG_LABELS[tag]}
    </Chip>)}</div>
  </fieldset>;
}
