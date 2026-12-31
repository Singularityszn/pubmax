"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { authedActionJson } from "@/lib/authedFetch";
import { ICON_SIZE } from "@/lib/iconScale";
import { SOCIAL_STORIES_PATH, type SocialStory } from "@/lib/socialStories";
import "./socialStories.css";

// Without a loading state of its own, a download would blank the whole row.
const StoryComposer = dynamic(() => import("./StoryComposer"), { loading: () => null });
const StoryViewer = dynamic(() => import("./StoryViewer"), { loading: () => null });

function groupStories(stories: SocialStory[]) {
  const groups = new Map<string, SocialStory[]>();
  for (const story of stories) {
    const group = groups.get(story.authorHandle);
    if (group) group.push(story);
    else groups.set(story.authorHandle, [story]);
  }
  return [...groups.values()].map((items) => {
    const ordered = items.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    const first = ordered[0]!;
    const unseen = ordered.find((story) => !story.seen);
    return { items: ordered, first, startId: unseen?.id ?? first.id, unread: !first.owned && Boolean(unseen) };
  }).sort((left, right) => Number(right.first.owned) - Number(left.first.owned) || Number(right.unread) - Number(left.unread));
}

type View = { id: string; order: string[] };

export default function SocialStoriesRow({ viewerHandle, onPostToFeed }: { viewerHandle: string; onPostToFeed?: () => void }) {
  const [stories, setStories] = useState<SocialStory[]>([]);
  const [failed, setFailed] = useState(false);
  const [composing, setComposing] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [muted, setMuted] = useState(true);
  const [notice, setNotice] = useState("");
  const read = useRef<AbortController | null>(null);
  const loaded = useRef(false);
  const seen = useRef(new Set<string>());
  const opener = useRef<HTMLButtonElement | null>(null);
  const fallback = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => opener.current?.isConnected ? opener.current : fallback.current, []);

  const refresh = useCallback(async () => {
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    try {
      const { response, body } = await authedActionJson<{ stories: SocialStory[] }>(
        SOCIAL_STORIES_PATH, { cache: "no-store", signal: controller.signal }, { requiresIdentity: true },
      );
      if (!response.ok || !Array.isArray(body.stories)) throw new Error("Stories unavailable");
      if (!controller.signal.aborted) {
        setStories(body.stories.map((story) => ({ ...story, seen: story.seen || seen.current.has(story.id) })));
        setFailed(false);
        loaded.current = true;
      }
    } catch {
      if (!controller.signal.aborted) {
        setStories([]);
        setView(null);
        setFailed(true);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    function recheck() { if (!document.hidden) void refresh(); }
    document.addEventListener("visibilitychange", recheck);
    return () => {
      read.current?.abort();
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [refresh]);

  useEffect(() => {
    if (!stories.length) return;
    const nextExpiry = Math.min(...stories.map((story) => Date.parse(story.expiresAt)));
    const timeout = window.setTimeout(() => {
      setStories((current) => current.filter((story) => Date.parse(story.expiresAt) > Date.now()));
    }, Math.max(nextExpiry - Date.now(), 0));
    return () => window.clearTimeout(timeout);
  }, [stories]);

  const groups = useMemo(() => groupStories(stories), [stories]);
  const ownStory = stories.some(({ owned }) => owned);
  const active = view ? stories.find(({ id }) => id === view.id) : undefined;
  const segments = active ? groups.find(({ first }) => first.authorHandle === active.authorHandle)?.items ?? [] : [];
  const order = view?.order.filter((id) => stories.some((story) => id === story.id)) ?? [];
  const activeIndex = active ? order.indexOf(active.id) : -1;

  function navigate(offset: number) {
    if (!view || !active || activeIndex < 0) return;
    const target = order[activeIndex + offset];
    if (target) setView({ ...view, id: target });
    else if (offset > 0) setView(null);
  }

  async function markSeen(story: SocialStory) {
    if (story.owned || story.seen || seen.current.has(story.id)) return;
    seen.current.add(story.id);
    try {
      const { response } = await authedActionJson(SOCIAL_STORIES_PATH, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: story.id, action: "seen" }),
      }, { requiresIdentity: true });
      if (!response.ok) throw new Error("Could not record view");
      setStories((current) => current.map((item) => item.id === story.id ? { ...item, seen: true } : item));
    } catch {
      seen.current.delete(story.id);
    }
  }

  const ownFace = stories.find(({ owned }) => owned)?.avatarUrl;
  // Your own ring needs no read, so it holds the row while the rest arrive.
  return (
    <section aria-label="Stories" className="socialStories">
      {failed ? (
        <p className="socialStories__failed" role="status">Couldn&rsquo;t load stories. <button type="button" onClick={() => void refresh()}>Try again</button></p>
      ) : (
        <ul className="socialStories__rings">
          <li><button ref={fallback} type="button" className="socialStories__ring" aria-label={ownStory ? "Add story" : "Your story, add one"} onClick={() => setComposing(true)}>
            <span className="socialStories__avatar socialStories__avatar--add">
              <HandleAvatar handle={viewerHandle} avatarUrl={ownFace} size={72} />
              <span className="socialStories__plus"><Plus size={ICON_SIZE.meta} aria-hidden="true" /></span>
            </span>
            <span>{ownStory ? "Add story" : "Your story"}</span>
          </button></li>
          {groups.map(({ first, startId, unread }) => {
            const name = first.owned ? "Your story" : first.authorName || first.authorHandle;
            return <li key={first.authorHandle}><button type="button" className="socialStories__ring"
              aria-label={`${name}${unread ? ", new story" : ""}`} onClick={(event) => {
                opener.current = event.currentTarget;
                setView({ id: startId, order: groups.flatMap(({ items }) => items.map(({ id }) => id)) });
              }}>
              <span className="socialStories__avatar" data-unread={unread} aria-hidden="true">
                <span>{first.avatarUrl ? <Image unoptimized width={72} height={72} src={first.avatarUrl} alt="" /> : (first.authorName || first.authorHandle).slice(0, 1).toUpperCase()}</span>
              </span>
              <span title={name}>{name}</span>
            </button></li>;
          })}
        </ul>
      )}
      {notice ? <p className="sr-only" role="status">{notice}</p> : null}
      {composing ? <StoryComposer onClose={() => setComposing(false)}
        onPostToFeed={onPostToFeed ? () => { setComposing(false); requestAnimationFrame(onPostToFeed); } : undefined} onPublish={(story) => {
        read.current?.abort();
        setStories((items) => [story, ...items.filter(({ id }) => id !== story.id)]);
        // Posting stopped the first read, and only that read knows your mates' stories.
        if (!loaded.current) void refresh();
        setNotice("Story posted.");
        setComposing(false);
      }} /> : null}
      {active ? <StoryViewer story={active} segments={segments} hasPrevious={activeIndex > 0} viewerHandle={viewerHandle} returnFocus={returnFocus}
        muted={muted} onMute={() => setMuted(!muted)} onClose={() => setView(null)} onPrevious={() => navigate(-1)} onNext={() => navigate(1)}
        onSeen={() => void markSeen(active)} onRemove={() => {
          read.current?.abort();
          setStories((current) => current.filter(({ id }) => id !== active.id));
          navigate(1);
        }} /> : null}
    </section>
  );
}
