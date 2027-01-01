"use client";

import { Chip } from "@/components/ui/chip";
import { OPEN_CRAWL_TAGS, OPEN_CRAWL_TAG_LABELS, OPEN_CRAWL_TAG_PICTURES, type OpenCrawlTag } from "@/lib/openCrawlTags";
import "./openCrawlTags.css";

export default function OpenCrawlTagFilter({ value, onChange }: {
  value: OpenCrawlTag | null;
  onChange: (value: OpenCrawlTag | null) => void;
}) {
  return <div className="openCrawlTags__choices" role="group" aria-label="Filter crawls">
    <Chip variant="category" aria-pressed={value === null} onClick={() => onChange(null)}>All</Chip>
    {OPEN_CRAWL_TAGS.map(tag => <Chip variant="category" key={tag} aria-pressed={value === tag}
      onClick={() => onChange(value === tag ? null : tag)}>
      <span aria-hidden="true">{OPEN_CRAWL_TAG_PICTURES[tag]}</span>{OPEN_CRAWL_TAG_LABELS[tag]}
    </Chip>)}
  </div>;
}
