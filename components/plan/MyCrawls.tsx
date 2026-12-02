"use client";

import type { Route } from "next";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { authedFetch } from "@/lib/authedFetch";
import type { listAccountCrawls } from "@/lib/planAccountCrawls.server";
import { isPlanId } from "@/lib/planId";
import { discardBody } from "@/lib/responseBody";
import styles from "./myCrawls.module.css";

type CrawlPage = Awaited<ReturnType<typeof listAccountCrawls>>;
type CrawlRead = { page: CrawlPage; cursor: string | null; attempt: number; failed: boolean };
const emptyPage: CrawlPage = { crawls: [], next: null };
const dateLabel = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" });

export default function MyCrawls({ compact = false }: { compact?: boolean }) {
  const { user, accountRevision } = useAuth();
  return user ? <MyCrawlsPanel key={`${user.id}:${accountRevision}`} compact={compact} /> : null;
}

function MyCrawlsPanel({ compact }: { compact: boolean }) {
  const [opened, setOpened] = useState(false);
  return compact ? (
    <details className={styles.panel} onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary>My crawls</summary>
      {opened ? <MyCrawlsList /> : null}
    </details>
  ) : (
    <section id="my-crawls" aria-labelledby="my-crawls-heading" className={styles.panel}>
      <h2 id="my-crawls-heading">My crawls</h2>
      <MyCrawlsList />
    </section>
  );
}

function MyCrawlsList() {
  const [cursor, setCursor] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<CrawlRead | null>(null);
  const page = read?.page ?? emptyPage;
  const loading = !read || read.cursor !== cursor || read.attempt !== attempt;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const path = cursor ? `/api/plans?before=${encodeURIComponent(cursor)}` : "/api/plans";
    async function load() {
      try {
        const response = await authedFetch(path, { signal, cache: "no-store" }, { requiresIdentity: true });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Could not read crawls");
        }
        const next = (await response.json()) as CrawlPage | null;
        if (!next || !Array.isArray(next.crawls) || (next.next !== null && typeof next.next !== "string")
          || next.crawls.some((crawl) => !crawl || !isPlanId(crawl.id) || typeof crawl.title !== "string"
            || typeof crawl.startTime !== "string" || !Number.isFinite(Date.parse(crawl.startTime)))) {
          throw new Error("Invalid crawl list");
        }
        if (signal.aborted) return;
        setRead((current) => ({
          page: cursor && current ? { ...next, crawls: [...current.page.crawls, ...next.crawls] } : next,
          cursor,
          attempt,
          failed: false,
        }));
      } catch {
        if (!signal.aborted) setRead((current) => ({ page: current?.page ?? emptyPage, cursor, attempt, failed: true }));
      }
    }
    void load();
    return () => controller.abort();
  }, [cursor, attempt]);

  return (
    <>
      {page.crawls.length > 0 ? (
        <RowList label="My crawls">
          {page.crawls.map((crawl) => (
            <RowListItem key={crawl.id} title={crawl.title} href={`/plan/${crawl.id}` as Route} prefetch={false}
              meta={<time dateTime={crawl.startTime}>{dateLabel.format(new Date(crawl.startTime))}</time>} />
          ))}
        </RowList>
      ) : null}
      {loading ? <p role="status">Loading your crawls…</p> : read.failed ? (
        <div>
          <p role="status">Could not load your crawls.</p>
          <Button type="button" variant="secondary" onClick={() => setAttempt(attempt + 1)}>Try again</Button>
        </div>
      ) : !page.crawls.length ? <p>Plans you make or join will appear here.</p> : null}
      {page.next && !read?.failed ? (
        <Button type="button" variant="secondary" disabled={loading} onClick={() => setCursor(page.next)}>Show more crawls</Button>
      ) : null}
    </>
  );
}
