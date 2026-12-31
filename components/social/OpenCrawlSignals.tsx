import { OPEN_CRAWL_TAG_LABELS, type OpenCrawlTag } from "@/lib/openCrawlTags";

type OpenCrawlSignalsProps = {
  tags?: readonly OpenCrawlTag[];
  newFacesWelcome?: boolean;
  className: string;
};

export function OpenCrawlSignals({ tags, newFacesWelcome, className }: OpenCrawlSignalsProps) {
  const tagLine = tags?.map((tag) => OPEN_CRAWL_TAG_LABELS[tag]).join(" · ");

  return <>
    {tagLine ? <p className={className}>{tagLine}</p> : null}
    {newFacesWelcome === true ? <p className={className}>New people welcome</p> : null}
  </>;
}
