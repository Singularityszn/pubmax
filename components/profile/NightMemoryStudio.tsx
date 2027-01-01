"use client";

import type { Route } from "next";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Check, Eye, LockKeyhole, UserPlus } from "lucide-react";

import "./NightMemoryStudio.css";

import StoryMomentControls from "@/components/profile/StoryMomentControls";
import NightAlbumDoor from "@/components/memories/NightAlbumDoor";
import { trackEvent, trackMeaningfulCoreAction } from "@/lib/analytics";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { publicationChoices, type StoryWorkspace } from "@/lib/nightAlbum";
import type { NightMomentKind } from "@/lib/nightMemory";
import {
  readMemoryStudioDraft, subscribeMemoryStudioDraft,
  writeMemoryStudioDraft, type MemoryStudioDraft,
} from "@/lib/socialDrafts";
import OptionalVenueField from "@/components/messages/OptionalVenueField";
import { Button } from "@/components/ui/button";

type Memory = { id: string; title: string; createdAt: string };
type Moment = { id: string; kind: NightMomentKind; caption: string; venueId: string | null; createdAt: string };
/** A published Story, public or unlisted, is read at /recap/[storyId]. */
function storyRecapHref(storyId: string): Route {
  return `/recap/${encodeURIComponent(storyId)}` as Route;
}

type Story = StoryWorkspace["story"];
type PublicationConfirmation = { storyId: string; proposalId: string; confirmationToken: string; visibility: "public" | "unlisted"; momentCount: number; revision: number };

/** Every kind a kept Moment can be, so a saved photo is never printed by its id. */
const MOMENT_KIND_LABELS: Record<NightMomentKind, string> = {
  photo: "Photo",
  pint_drop: "Price",
  event: "Event",
  venue: "Place",
  quote: "Quote",
  person: "Person",
  side_quest: "Detour",
};

const MOMENT_LABELS: Record<MemoryStudioDraft["momentKind"], string> = {
  event: "Event",
  venue: "Place",
  quote: "Quote",
  person: "Person",
  // Stored kind id stays side_quest; only the label follows the voice spec.
  side_quest: "Detour",
};

function shouldShowFirstRun(loaded: boolean, memories: Memory[], stories: Story[]): boolean {
  return loaded && memories.length === 0 && stories.length === 0;
}

export default function NightMemoryStudio({ userId, memoriesRevision }: { userId: string; memoriesRevision?: number }) {
  const [draft, setDraft] = useState<MemoryStudioDraft>(() => readMemoryStudioDraft(userId));
  const [memories, setMemories] = useState<Memory[]>([]);
  const [memoryReload, setMemoryReload] = useState(0);
  const [memoriesFailed, setMemoriesFailed] = useState(false);
  const [storyReload, setStoryReload] = useState(0);
  const [storiesFailed, setStoriesFailed] = useState(false);
  const loadFailed = memoriesFailed || storiesFailed;
  const memoryReadRevisionRef = useRef(0);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  // True once both initial reads settle (success or error).
  // Gates the first-run onboarding callout so it never flickers during load.
  const [memoriesLoaded, setMemoriesLoaded] = useState(false);
  const [storiesLoaded, setStoriesLoaded] = useState(false);
  const studioLoaded = memoriesLoaded && storiesLoaded;
  const [selectedStoryId, setSelectedStoryId] = useState("");
  const [workspace, setWorkspace] = useState<StoryWorkspace | null>(null);
  const [editedCopy, setEditedCopy] = useState<Pick<Story, "title" | "summary"> | null>(null);
  const preview = editedCopy ?? workspace?.story;
  const unsaved = editedCopy !== null && (editedCopy.title !== workspace?.story.title || editedCopy.summary !== workspace?.story.summary);
  const [selectedMomentIds, setSelectedMomentIds] = useState<string[]>([]);
  const [publishVisibility, setPublishVisibility] = useState<"public" | "unlisted">("unlisted");
  const [confirmation, setConfirmation] = useState<PublicationConfirmation | null>(null);
  const [inviteHandle, setInviteHandle] = useState("");
  // Removal is TWO BEATS: the Remove control arms this, and only the confirm
  // beside it spends the DELETE. A private night is not undone by one stray tap.
  const [pendingRemoval, setPendingRemoval] = useState<
    { kind: "memory" | "moment"; id: string } | null
  >(null);
  const [contributionDraft, setContributionDraft] = useState<{ kind: NightMomentKind; caption: string; venueId: string; venueName?: string }>({
    kind: "quote",
    caption: "",
    venueId: "",
  });
  const selectedStoryIdRef = useRef("");
  const previewRevisionRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const readRevision = ++memoryReadRevisionRef.current;
    const isCurrentRead = () => !controller.signal.aborted && readRevision === memoryReadRevisionRef.current;
    void authedActionFetch("/api/night-memories", { signal: controller.signal }, { requiresIdentity: true }).then(async (response) => {
      if (!response.ok) throw new Error("Memory read failed");
      const nextMemories = ((await response.json()) as { memories?: Memory[] }).memories ?? [];
      if (!isCurrentRead()) return;
      setMemories(nextMemories);
      setMemoriesFailed(false);
      setMemoriesLoaded(true);
      setDraft((current) => ({
        ...current,
        selectedMemoryId: nextMemories.some((item) => item.id === current.selectedMemoryId)
          ? current.selectedMemoryId
          : (nextMemories[0]?.id ?? ""),
      }));
    }).catch(() => {
      if (isCurrentRead()) {
        setMemoriesFailed(true);
        setMemoriesLoaded(true);
      }
    });
    return () => controller.abort();
  }, [userId, memoriesRevision, memoryReload]);

  useEffect(() => {
    const controller = new AbortController();
    void authedActionFetch("/api/night-stories", { signal: controller.signal }, { requiresIdentity: true }).then(async (response) => {
      if (!response.ok) throw new Error("Story read failed");
      const nextStories = ((await response.json()) as { stories?: Story[] }).stories ?? [];
      if (controller.signal.aborted) return;
      setStories(nextStories);
      setStoriesFailed(false);
      setStoriesLoaded(true);
      const current = selectedStoryIdRef.current;
      const nextStoryId = nextStories.some((story) => story.id === current && story.membership?.status !== "invited")
        ? current
        : (nextStories.find((story) => story.status === "draft" && story.membership?.status !== "invited")?.id
          ?? nextStories.find((story) => story.membership?.status !== "invited")?.id
          ?? "");
      selectedStoryIdRef.current = nextStoryId;
      setSelectedStoryId(nextStoryId);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setStoriesFailed(true);
        setStoriesLoaded(true);
      }
    });
    return () => controller.abort();
  }, [userId, storyReload]);

  useEffect(() => {
    writeMemoryStudioDraft(userId, draft);
  }, [draft, userId]);

  useEffect(() => subscribeMemoryStudioDraft(userId, () => {
    setDraft(readMemoryStudioDraft(userId));
  }), [userId]);

  useEffect(() => {
    if (!draft.selectedMemoryId) {
      queueMicrotask(() => setMoments([]));
      return;
    }
    const controller = new AbortController();
    void authedActionFetch(`/api/night-memories/${encodeURIComponent(draft.selectedMemoryId)}/moments`, {
      signal: controller.signal,
    }, { requiresIdentity: true }).then(async (response) => {
      if (!controller.signal.aborted && response.ok) {
        setMoments(((await response.json()) as { moments?: Moment[] }).moments ?? []);
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [draft.selectedMemoryId]);

  useEffect(() => {
    if (!selectedStoryId) {
      queueMicrotask(() => setWorkspace(null));
      return;
    }
    const controller = new AbortController();
    void authedActionFetch(`/api/night-stories/${encodeURIComponent(selectedStoryId)}/workspace`, {
      signal: controller.signal,
    }, { requiresIdentity: true }).then(async (response) => {
      const body = await response.json().catch(() => ({})) as StoryWorkspace & { error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok || !body.story) {
        setWorkspace(null);
        setMessage(errorMessageFrom(body, "Couldn't load that recap."));
        return;
      }
      setWorkspace(body);
      setSelectedMomentIds(body.story.publishedMomentIds ?? []);
      setConfirmation(null);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("Couldn't load that recap.");
    });
    return () => controller.abort();
  }, [selectedStoryId]);

  async function refreshWorkspace(storyId: string = selectedStoryId): Promise<boolean> {
    if (!storyId) return false;
    const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(storyId)}/workspace`, {}, { requiresIdentity: true });
    const body = await response.json().catch(() => ({})) as StoryWorkspace & { error?: string };
    if (!response.ok || !body.story) throw new Error(errorMessageFrom(body, "Couldn't load that recap."));
    if (selectedStoryIdRef.current !== storyId) return false;
    setWorkspace(body);
    setStories((current) => current.map((story) => story.id === body.story.id ? body.story : story));
    return true;
  }

  function update(patch: Partial<MemoryStudioDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function selectStory(storyId: string) {
    if (storyId === selectedStoryIdRef.current) return;
    selectedStoryIdRef.current = storyId;
    previewRevisionRef.current += 1;
    setSelectedStoryId(storyId);
    setEditedCopy(null);
    setWorkspace(null);
    setSelectedMomentIds([]);
    setConfirmation(null);
  }

  function invalidatePublication() {
    previewRevisionRef.current += 1;
    setConfirmation(null);
  }

  function refreshMemoriesAfterMutation() {
    // Retire older reads before the successful write changes the local shelf.
    memoryReadRevisionRef.current += 1;
    setMemoryReload((current) => current + 1);
  }

  async function createMemory(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
      const response = await authedActionFetch("/api/night-memories", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: draft.memoryTitle }),
    }, { requiresIdentity: true });
    const body = await response.json().catch(() => ({})) as { memory?: Memory; error?: string };
    setSaving(false);
    if (!response.ok || !body.memory) return setMessage(errorMessageFrom(body, "Couldn't save that night."));
    refreshMemoriesAfterMutation();
    setMemories((current) => [body.memory!, ...current]);
    update({ memoryTitle: "", selectedMemoryId: body.memory.id, storyTitle: body.memory.title });
    setMessage("Night saved. Only you can see it.");
  }

  async function addMoment(event: FormEvent) {
    event.preventDefault();
    if (!draft.selectedMemoryId) return setMessage("Choose a night first.");
    if (draft.venueId && !draft.venueName) return setMessage("Choose the pub again before saving.");
    setSaving(true);
      const response = await authedActionFetch(`/api/night-memories/${encodeURIComponent(draft.selectedMemoryId)}/moments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: draft.momentKind,
        caption: draft.momentCaption,
        venueId: draft.venueId || null,
        occurredAt: new Date().toISOString(),
      }),
    }, { requiresIdentity: true });
    const body = await response.json().catch(() => ({})) as { moment?: Moment; error?: string };
    setSaving(false);
    if (!response.ok || !body.moment) return setMessage(errorMessageFrom(body, "Couldn't save that. Try again."));
    setMoments((current) => [body.moment!, ...current]);
    update({ momentCaption: "", venueId: "", venueName: "" });
    trackEvent("night_moment_saved", { kind: body.moment.kind, visibility: "private" });
    setMessage("Saved. Only you can see it.");
  }

  async function createStory(event: FormEvent) {
    event.preventDefault();
    if (!draft.selectedMemoryId) return setMessage("Choose a night first.");
    setSaving(true);
      const response = await authedActionFetch("/api/night-stories", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memoryId: draft.selectedMemoryId, title: draft.storyTitle, summary: draft.storySummary }),
    }, { requiresIdentity: true });
    const body = await response.json().catch(() => ({})) as { story?: Story; error?: string };
    setSaving(false);
    if (!response.ok || !body.story) return setMessage(errorMessageFrom(body, "Couldn't create that recap."));
    const ownedStory: Story = { ...body.story, membership: { role: "host", status: "accepted", joinedAt: null } };
    setStories((current) => [ownedStory, ...current]);
    selectStory(body.story.id);
    update({ storyTitle: "", storySummary: "" });
    setMessage("Recap draft created. It stays private until you publish it.");
  }

  /**
   * Remove one private Memory, with the Moments inside it.
   *
   * The server owns the rules (owner only, checked at the table, and a refusal
   * for a Memory a published Story stands on). This prints what it answered
   * rather than deciding anything of its own.
   */
  async function removeMemory(memoryId: string) {
    setSaving(true);
    setMessage("");
    try {
      const response = await authedActionFetch(
        `/api/night-memories/${encodeURIComponent(memoryId)}`,
        { method: "DELETE" },
        { requiresIdentity: true },
      );
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't remove that night."));
      refreshMemoriesAfterMutation();
      setPendingRemoval(null);
      setMemories((current) => current.filter((memory) => memory.id !== memoryId));
      setStories((current) => current.filter((story) => story.memoryId !== memoryId));
      setDraft((current) => current.selectedMemoryId === memoryId ? { ...current, selectedMemoryId: "" } : current);
      setMessage("Night removed, with its photos and notes.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't remove that night.");
    } finally {
      setSaving(false);
    }
  }

  /** Remove one private Moment. Its photo leaves with it. */
  async function removeMoment(momentId: string) {
    setSaving(true);
    setMessage("");
    try {
      const response = await authedActionFetch(
        `/api/night-moments/${encodeURIComponent(momentId)}`,
        { method: "DELETE" },
        { requiresIdentity: true },
      );
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't remove that."));
      setPendingRemoval(null);
      setMoments((current) => current.filter((moment) => moment.id !== momentId));
      setMessage("Removed, with its photo.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't remove that.");
    } finally {
      setSaving(false);
    }
  }

  async function saveStoryPreview(event: FormEvent) {
    event.preventDefault();
    if (!workspace || !preview || workspace.story.status !== "draft") return;
    setSaving(true);
    setMessage("");
    const storyId = workspace.story.id;
    try {
      const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(storyId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: preview.title, summary: preview.summary }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { story?: Story; error?: string };
      if (!response.ok || !body.story) throw new Error(errorMessageFrom(body, "Couldn't save that recap."));
      if (selectedStoryIdRef.current !== storyId) return;
      setEditedCopy(null);
      setWorkspace((current) => current ? { ...current, story: body.story! } : current);
      setStories((current) => current.map((story) => story.id === body.story!.id ? body.story! : story));
      setConfirmation(null);
      setMessage("Recap saved. It is still private.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't save that recap.");
    } finally {
      setSaving(false);
    }
  }

  async function decideStoryInvitation(storyId: string, decision: "accept" | "decline") {
    setSaving(true);
    setMessage("");
    try {
      const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(storyId)}/contributors`, {
        method: decision === "accept" ? "PATCH" : "DELETE",
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't update that invite."));
      if (decision === "decline") {
        setStories((current) => current.filter((story) => story.id !== storyId));
        if (selectedStoryIdRef.current === storyId) selectStory("");
        setMessage("Invite declined.");
        return;
      }
      setStories((current) => current.map((story) => story.id === storyId
        ? { ...story, membership: { ...(story.membership ?? { role: "contributor", joinedAt: null }), status: "accepted" } }
        : story));
      if (selectedStoryIdRef.current !== storyId) selectStory(storyId);
      else await refreshWorkspace(storyId);
      setMessage("Invite accepted. You choose which of your photos and notes are included.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't update that invite.");
    } finally {
      setSaving(false);
    }
  }

  async function setMomentConsent(momentId: string, status: "approved" | "withdrawn") {
    if (!workspace) return;
    setSaving(true);
    invalidatePublication();
    try {
      const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(workspace.story.id)}/consents`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ momentId, status }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't save your choice."));
      if (!await refreshWorkspace(workspace.story.id)) return;
      if (status === "withdrawn") setSelectedMomentIds((current) => current.filter((id) => id !== momentId));
      setConfirmation(null);
      setMessage(status === "approved" ? "The host can now include this in the recap." : "Approval withdrawn.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't save your choice.");
    } finally {
      setSaving(false);
    }
  }

  // Author-confirm the alt text on the caller's OWN photo Moment. Saving their
  // typed words IS the confirmation (no AI provider in v1). A confirmed
  // description is what unblocks that photo for publication.
  async function saveMomentAltText(momentId: string, altText: string) {
    if (!workspace) return;
    setSaving(true);
    invalidatePublication();
    try {
      const response = await authedActionFetch(`/api/night-moments/${encodeURIComponent(momentId)}/alt-text`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ altText }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { altTextConfirmed?: boolean; error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't save that description."));
      if (!await refreshWorkspace(workspace.story.id)) return;
      setMessage(body.altTextConfirmed
        ? "Description saved. This photo can now be published."
        : "Description removed. Add one before you publish this photo.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't save that description.");
    } finally {
      setSaving(false);
    }
  }

  async function addStoryContribution(event: FormEvent) {
    event.preventDefault();
    if (!workspace || workspace.caller.canEdit || workspace.story.status !== "draft") return;
    const storyId = workspace.story.id;
    setSaving(true);
    setMessage("");
    try {
      const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(storyId)}/moments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: contributionDraft.kind,
          caption: contributionDraft.caption,
          venueId: contributionDraft.venueId || null,
          occurredAt: new Date().toISOString(),
        }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { moment?: Moment; error?: string };
      if (!response.ok || !body.moment) throw new Error(errorMessageFrom(body, "Couldn't add that."));
      if (!await refreshWorkspace(storyId)) return;
      setContributionDraft({ kind: "quote", caption: "", venueId: "" });
      setMessage("Added. The host can't include it until you approve it below.");
      trackEvent("night_moment_saved", { kind: body.moment.kind, visibility: "private", source: "story_contribution" });
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't add that.");
    } finally {
      setSaving(false);
    }
  }

  async function inviteContributor(event: FormEvent) {
    event.preventDefault();
    if (!workspace || !inviteHandle.trim()) return;
    setSaving(true);
    invalidatePublication();
    try {
      const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(workspace.story.id)}/contributors`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle: inviteHandle, role: "contributor" }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't invite them."));
      setInviteHandle("");
      if (!await refreshWorkspace(workspace.story.id)) return;
      setConfirmation(null);
      setMessage("Invite sent. Their photos and notes stay private until they agree to share them.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't invite them.");
    } finally {
      setSaving(false);
    }
  }

  const { offered, chosenIds, held } = publicationChoices(workspace, selectedMomentIds);

  async function proposePublication() {
    if (!workspace || unsaved || chosenIds.length === 0) return;
    setSaving(true);
    setMessage("");
    const storyId = workspace.story.id;
    const revision = previewRevisionRef.current;
    try {
      const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(storyId)}/publish-proposals`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ momentIds: chosenIds, visibility: publishVisibility }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { proposal?: { id: string }; confirmationToken?: string; error?: string };
      if (!response.ok || !body.proposal || !body.confirmationToken) throw new Error(errorMessageFrom(body, "Couldn't prepare that recap."));
      if (selectedStoryIdRef.current !== storyId || previewRevisionRef.current !== revision) return;
      setConfirmation({
        storyId,
        proposalId: body.proposal.id,
        confirmationToken: body.confirmationToken,
        visibility: publishVisibility,
        momentCount: chosenIds.length,
        revision,
      });
      setMessage("Ready to share. Check who will see it, then confirm.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't prepare that recap.");
    } finally {
      setSaving(false);
    }
  }

  async function confirmPublication() {
    if (!workspace || unsaved || !confirmation || confirmation.storyId !== workspace.story.id || confirmation.revision !== previewRevisionRef.current) return;
    setSaving(true);
    try {
      const response = await authedActionFetch(`/api/night-stories/${encodeURIComponent(workspace.story.id)}/publish-confirmations`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposalId: confirmation.proposalId, confirmationToken: confirmation.confirmationToken }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { story?: Story; error?: string };
      if (!response.ok || !body.story) throw new Error(errorMessageFrom(body, "Couldn't publish that recap."));
      setConfirmation(null);
      trackEvent("night_story_published", { contributors: workspace.contributors.length, moments: chosenIds.length });
      trackEvent("story_published", { visibility: publishVisibility, contributors: workspace.contributors.length, moments: chosenIds.length });
      trackMeaningfulCoreAction("story_published");
      if (!await refreshWorkspace(workspace.story.id)) return;
      setMessage("Recap published. The rest of this night stays private.");
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Couldn't publish that recap.");
    } finally {
      setSaving(false);
    }
  }

  const visibleStories = [
    ...stories.filter((story) => story.membership?.status === "invited"),
    ...stories.filter((story) => story.membership?.status !== "invited").slice(0, 8),
  ];

  return (
    <section className="memoryStudio" id="night-memories" aria-labelledby="memory-studio-title">
      <div className="memoryStudioHeader">
        <div>
          <h3 id="memory-studio-title">Saved nights</h3>
        </div>
        <p>Only you can see these until you share them.</p>
        <Link className="memoryCaptureLink" href="/moment">Save a photo</Link>
      </div>

      {!loadFailed && shouldShowFirstRun(studioLoaded, memories, stories) ? (
        <div className="memoryStudioFirstRun" role="status">
          <p className="memoryStudioFirstRunTitle">No saved nights yet.</p>
        </div>
      ) : null}

      <div className="memoryStudioFlow">
        <form onSubmit={createMemory}>
          <span className="memoryStudioStep">1</span>
          <h4>Save a night</h4>
          <label><span>Name</span><input value={draft.memoryTitle} onChange={(event) => update({ memoryTitle: event.target.value })} maxLength={120} placeholder="Friday in Soho" required /></label>
          <Button variant="secondary" type="submit" disabled={saving}>Save night</Button>
        </form>

        {memories.length ? <form onSubmit={addMoment}>
          <span className="memoryStudioStep">2</span>
          <h4>Add a photo or note</h4>
          <label><span>Night</span><select value={draft.selectedMemoryId} onChange={(event) => update({ selectedMemoryId: event.target.value })} required><option value="">Choose a night</option>{memories.map((memory) => <option value={memory.id} key={memory.id}>{memory.title}</option>)}</select></label>
          <label><span>Kind</span><select value={draft.momentKind} onChange={(event) => update({ momentKind: event.target.value as MemoryStudioDraft["momentKind"] })}>{Object.entries(MOMENT_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
          <label><span>What happened?</span><textarea value={draft.momentCaption} onChange={(event) => update({ momentCaption: event.target.value })} maxLength={500} rows={3} placeholder="We found a band in a basement bar." required /></label>
          <OptionalVenueField venueId={draft.venueId} venueName={draft.venueName} disabled={saving} onChange={(venue) => update({ venueId: venue?.id ?? "", venueName: venue?.name ?? "" })} />
          <Button variant="secondary" type="submit" disabled={saving || !draft.selectedMemoryId || Boolean(draft.venueId && !draft.venueName)}>Save note</Button>
        </form> : null}

        {memories.length ? <form onSubmit={createStory}>
          <span className="memoryStudioStep">3</span>
          <h4>Make a recap</h4>
          <label><span>Title</span><input value={draft.storyTitle} onChange={(event) => update({ storyTitle: event.target.value })} maxLength={120} placeholder="Friday in Soho" required /></label>
          <label><span>Intro <small>optional</small></span><textarea value={draft.storySummary} onChange={(event) => update({ storySummary: event.target.value })} maxLength={500} rows={3} placeholder="What happened that night?" /></label>
          <Button variant="secondary" type="submit" disabled={saving || !draft.selectedMemoryId}>Create draft</Button>
        </form> : null}
      </div>

      {memories.length || stories.length ? <div className="memoryStudioShelf">
        <div><strong>{memories.length}</strong><span>Nights</span></div>
        <div><strong>{moments.length}</strong><span>Photos and notes</span></div>
        <div><strong>{stories.length}</strong><span>Recaps</span></div>
      </div> : null}
      {memories.length ? (
        <section className="memoryKeepShelf" aria-labelledby="memory-keep-title">
          <h4 id="memory-keep-title">Your nights</h4>
          <ul className="memoryKeepList" aria-label="Your nights">
            {memories.map((memory) => {
              const held = memory.id === draft.selectedMemoryId;
              const armed = pendingRemoval?.kind === "memory" && pendingRemoval.id === memory.id;
              return (
                <li key={memory.id} data-active={held ? "" : undefined}>
                  <div className="memoryKeepRow">
                    <button
                      type="button"
                      className="memoryKeepRow__select"
                      aria-pressed={held}
                      onClick={() => { setPendingRemoval(null); update({ selectedMemoryId: memory.id }); }}
                    >
                      <span>{memory.title}</span>
                      {held ? <small>{moments.length === 1 ? "1 item" : `${moments.length} items`}</small> : null}
                    </button>
                    {armed ? null : (
                      <button
                        type="button"
                        className="memoryKeepRemove"
                        disabled={saving}
                        onClick={() => setPendingRemoval({ kind: "memory", id: memory.id })}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  {armed ? (
                    <div className="memoryKeepConfirm" role="group" aria-label={`Remove ${memory.title}`}>
                      <p>Remove this night and all its photos and notes?</p>
                      <button type="button" disabled={saving} onClick={() => void removeMemory(memory.id)}>
                        Remove for good
                      </button>
                      <button
                        type="button"
                        className="memoryKeepConfirm__keep"
                        disabled={saving}
                        onClick={() => setPendingRemoval(null)}
                      >
                        Keep it
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {moments.length ? (
            <ul className="memoryKeepList memoryKeepList--moments" aria-label="Photos and notes from this night">
              {moments.map((moment) => {
                const armed = pendingRemoval?.kind === "moment" && pendingRemoval.id === moment.id;
                const title = moment.caption || moment.venueId || MOMENT_KIND_LABELS[moment.kind];
                return (
                  <li key={moment.id}>
                    <div className="memoryKeepRow">
                      <span className="memoryKeepRow__moment">
                        <strong>{title}</strong>
                        <small>{MOMENT_KIND_LABELS[moment.kind]}</small>
                      </span>
                      {armed ? null : (
                        <button
                          type="button"
                          className="memoryKeepRemove"
                          disabled={saving}
                          onClick={() => setPendingRemoval({ kind: "moment", id: moment.id })}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    {armed ? (
                      <div className="memoryKeepConfirm" role="group" aria-label={`Remove ${title}`}>
                        <p>Remove this and its photo?</p>
                        <button type="button" disabled={saving} onClick={() => void removeMoment(moment.id)}>
                          Remove for good
                        </button>
                        <button
                          type="button"
                          className="memoryKeepConfirm__keep"
                          disabled={saving}
                          onClick={() => setPendingRemoval(null)}
                        >
                          Keep it
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      ) : null}

      {stories.length ? (
        <ul className="memoryStoryList" aria-label="Your recaps">
          {visibleStories.map((story) => (
            <li key={story.id} data-active={story.id === selectedStoryId ? "" : undefined}>
              <button className="memoryStoryList__select" type="button" onClick={() => selectStory(story.id)} aria-pressed={story.id === selectedStoryId} disabled={story.membership?.status === "invited"}>
                <span>{story.title}</span>
                <small>{story.membership?.status === "invited" ? "Invite" : story.status === "draft" ? "Private draft" : story.visibility}</small>
              </button>
              {story.membership?.status === "invited" ? <div className="memoryStoryList__invite"><Button variant="secondary" type="button" disabled={saving} onClick={() => void decideStoryInvitation(story.id, "accept")}>Accept</Button><Button variant="secondary" type="button" disabled={saving} onClick={() => void decideStoryInvitation(story.id, "decline")}>Decline</Button></div> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {workspace ? (
        <section className="memoryStoryReview" aria-labelledby="story-review-title">
          <div className="memoryStoryReview__header">
            <div>
              <p className="profileSectionKicker">{workspace.caller.canEdit ? "Recap preview" : "Recap preview"}</p>
              <h4 id="story-review-title">{workspace.caller.canEdit ? "What people will see" : "Choose what the recap can include"}</h4>
            </div>
            <span className="memoryStoryReview__privacy"><LockKeyhole size={16} aria-hidden="true" />{workspace.story.status === "draft" ? "Private" : `Published · ${workspace.story.visibility}`}</span>
          </div>

          <NightAlbumDoor storyId={workspace.story.id} title={workspace.story.title} onClosed={() => { invalidatePublication(); void refreshWorkspace().catch((cause: Error) => setMessage(cause.message)); }} />
          <form className="memoryStoryReview__copy" onSubmit={saveStoryPreview}>
            <label><span>Title</span><input value={preview?.title ?? ""} maxLength={120} disabled={workspace.story.status !== "draft" || !workspace.caller.canEdit || saving} onChange={(event) => { invalidatePublication(); setEditedCopy({ ...(preview ?? workspace.story), title: event.currentTarget.value }); }} required /></label>
            <label><span>Intro</span><textarea value={preview?.summary ?? ""} maxLength={500} rows={3} disabled={workspace.story.status !== "draft" || !workspace.caller.canEdit || saving} onChange={(event) => { invalidatePublication(); setEditedCopy({ ...(preview ?? workspace.story), summary: event.currentTarget.value }); }} /></label>
            {workspace.story.status === "draft" && workspace.caller.canEdit ? <Button variant="secondary" type="submit" disabled={saving}>Save</Button> : null}
          </form>

          {workspace.story.status === "draft" && !workspace.caller.canEdit ? (
            <form className="memoryStoryReview__contribution" onSubmit={addStoryContribution}>
              <div>
                <strong>Add a photo or note</strong>
                <p>It stays private until you approve it below. The host can&rsquo;t publish it without your approval.</p>
              </div>
              <label><span>Kind</span><select value={contributionDraft.kind} disabled={saving} onChange={(event) => setContributionDraft((current) => ({ ...current, kind: event.target.value as NightMomentKind }))}>{Object.entries(MOMENT_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
              <label><span>What happened?</span><textarea value={contributionDraft.caption} disabled={saving} onChange={(event) => setContributionDraft((current) => ({ ...current, caption: event.target.value }))} maxLength={500} rows={3} placeholder="What would you add?" required /></label>
              <OptionalVenueField venueId={contributionDraft.venueId} venueName={contributionDraft.venueName} disabled={saving} onChange={(venue) => setContributionDraft((current) => ({ ...current, venueId: venue?.id ?? "", venueName: venue?.name ?? "" }))} />
              <Button variant="secondary" type="submit" disabled={saving || !contributionDraft.caption.trim()}>Add</Button>
            </form>
          ) : null}

          <div className="memoryStoryReview__moments">
            <div><strong>{workspace.story.status === "draft" ? "Choose what to include" : "In this recap"}</strong>
              {workspace.story.status === "draft" ? <span>{chosenIds.length} selected</span> : null}
            </div>
            {offered.length ? (
              <ul>
                {offered.map((moment) => {
                  const published = workspace.story.status === "published" && Boolean(workspace.story.publishedMomentIds?.includes(moment.id));
                  const canSelect = moment.ownedByCaller || moment.consent === "approved";
                  return (
                    <li key={moment.id}>
                      <label>
                        {workspace.caller.canEdit && workspace.story.status === "draft" ? <input type="checkbox" checked={selectedMomentIds.includes(moment.id)} disabled={!canSelect || saving} onChange={(event) => { invalidatePublication(); setSelectedMomentIds((current) => event.target.checked ? [...new Set([...current, moment.id])] : current.filter((id) => id !== moment.id)); }} /> : null}
                        <span><strong>{moment.caption || moment.venueName || MOMENT_KIND_LABELS[moment.kind]}</strong><small>{published ? "On the recap page" : moment.ownedByCaller ? "Private" : moment.consent === "approved" ? "Contributor approved" : "Waiting for approval"}</small></span>
                      </label>
                      {moment.ownedByCaller ? (
                        <StoryMomentControls moment={moment} draft={workspace.story.status === "draft"} published={published}
                          saving={saving} onConsent={setMomentConsent} onSaveAlt={saveMomentAltText} />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : <p>{workspace.caller.canEdit ? "Add a photo or note first." : "Nothing added yet."}</p>}
            {held.map((pub, index) => <p key={index}>{pub} stays private. We can’t confirm you checked in there.</p>)}
          </div>

          {workspace.story.status === "draft" && workspace.caller.canEdit ? (
            <div className="memoryStoryReview__controls">
              <form onSubmit={inviteContributor}>
                <label><span><UserPlus size={16} aria-hidden="true" />Invite someone</span><input value={inviteHandle} onChange={(event) => setInviteHandle(event.target.value)} placeholder="Handle" maxLength={30} /></label>
                <Button variant="secondary" type="submit" disabled={saving || !inviteHandle.trim()}>Invite</Button>
              </form>
              <div className="memoryStoryReview__publish">
                <label><span>Who can see it</span><select value={publishVisibility} disabled={saving} onChange={(event) => { setPublishVisibility(event.target.value as "public" | "unlisted"); invalidatePublication(); }}><option value="unlisted">Anyone with the link</option><option value="public">Public recap page</option></select></label>
                {unsaved ? <p role="status">Save your changes first.</p> : null}
                <Button variant="secondary" type="button" disabled={saving || unsaved || chosenIds.length === 0} onClick={() => void proposePublication()}><Eye size={16} aria-hidden="true" />Review</Button>
              </div>
            </div>
          ) : null}

          {workspace.story.status === "published" ? (
            <p className="memoryStoryReview__recap">
              <Link<string> href={storyRecapHref(workspace.story.id)}>Open recap</Link>
            </p>
          ) : null}

          {confirmation ? (
            <div className="memoryStoryReview__confirmation" role="group" aria-label="Confirm publishing">
              <Check size={16} aria-hidden="true" />
              <div><strong>Publish {confirmation.momentCount} {confirmation.momentCount === 1 ? "item" : "items"}?</strong><p>{confirmation.visibility === "public" ? "Anyone can open this recap, and search engines can list it." : "Only people with the link can open it."} We check everyone&rsquo;s approval again when you publish.</p></div>
              <Button variant="secondary" type="button" disabled={saving} onClick={() => void confirmPublication()}>{saving ? "Publishing…" : "Publish"}</Button>
              <Button variant="secondary" type="button" className="memoryStoryReview__cancel" onClick={() => setConfirmation(null)}>Cancel</Button>
            </div>
          ) : null}
        </section>
      ) : null}
      {message ? <p role="status" className="accountHubMessage">{message}</p> : null}
      {loadFailed ? (
        <div role="status">
          <p className="accountHubMessage">Couldn&rsquo;t load your saved nights.</p>
          <Button
            variant="secondary"
            type="button"
            onClick={() => {
              if (memoriesFailed) setMemoryReload((current) => current + 1);
              if (storiesFailed) setStoryReload((current) => current + 1);
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}
    </section>
  );
}
