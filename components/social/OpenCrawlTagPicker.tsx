"use client";

import { Chip } from "@/components/ui/chip";
import { OPEN_CRAWL_TAGS, OPEN_CRAWL_TAG_LABELS, OPEN_CRAWL_TAG_PICTURES, OPEN_CRAWL_TAG_LIMIT, type OpenCrawlTag } from "@/lib/openCrawlTags";
import "./openCrawlTags.css";

export default function OpenCrawlTagPicker({ value, onChange, disabled = false }: {
  value: OpenCrawlTag[];
  onChange: (value: OpenCrawlTag[]) => void;
  disabled?: boolean;
}) {
  return <fieldset className="openCrawlTags" disabled={disabled}>
    <legend>Choose up to three tags.</legend>
    <div className="openCrawlTags__choices">{OPEN_CRAWL_TAGS.map(tag => <Chip variant="usual" key={tag}
      aria-pressed={value.includes(tag)} disabled={disabled || (!value.includes(tag) && value.length >= OPEN_CRAWL_TAG_LIMIT)}
      onClick={() => onChange(value.includes(tag) ? value.filter(item => item !== tag) : [...value, tag])}>
      <span aria-hidden="true">{OPEN_CRAWL_TAG_PICTURES[tag]}</span>{OPEN_CRAWL_TAG_LABELS[tag]}
    </Chip>)}</div>
  </fieldset>;
}
