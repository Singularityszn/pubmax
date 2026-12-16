import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { identityHandleStore } from "@/lib/identityHandleStore";
import { publicProfileRouteWithholdsNotFound } from "@/lib/profilePublicRoute.server";
import { normalizeHandle } from "@/lib/profiles";

import ProfilePageClient from "./ProfilePageClient";
import YouProfileClient from "./YouProfileClient";

// Public profile route /u/[handle]. Server shell: it owns the page metadata
// (so a shared live profile shows the handle, not the generic site title).
// The OG share card is supplied by the file-convention opengraph-image.tsx
// in this folder, so generateMetadata deliberately sets NO openGraph.images —
// Next merges the file-convention image in automatically.
//
// PRIVACY: the metadata resolves only the public handle alias so retired links
// canonicalise to the current handle. It never fetches profile content, drops,
// saves, or the follow graph, so the title/description cannot leak anything the
// page does not already render publicly. "you" is the viewer's own sentinel
// route, so it is noindex.

const YOU_SENTINEL = "you";

// generateMetadata and the page share this read within one request.
const resolveHandle = cache((handle: string) => identityHandleStore().resolve(handle));

type PageProps = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const requestedHandle = normalizeHandle((await params).handle);

  if (
    requestedHandle &&
    requestedHandle !== YOU_SENTINEL &&
    publicProfileRouteWithholdsNotFound(requestedHandle)
  ) {
    return {
      title: "Page not found",
      robots: { index: false, follow: false },
    };
  }

  // Missing / unusable handle, or the per-viewer "you" sentinel: keep it out of
  // search. Neither is a stable public profile URL worth indexing.
  if (!requestedHandle || requestedHandle === YOU_SENTINEL) {
    return {
      title: "Your profile",
      description: "Your PUBMAXX identity: your Pint Drops, saved venues, and crawls.",
      robots: { index: false, follow: false },
    };
  }

  // Resolve a retired public handle before publishing a canonical. Only an
  // explicit live result can publish the resolved handle. A missing answer,
  // storage failure, or tombstone keeps the requested URL out of search.
  let handle = requestedHandle;
  let canonicalVerified = false;
  let accountHasLeft = false;
  try {
    const resolution = await resolveHandle(requestedHandle);
    if (!resolution) {
      return {
        title: "Page not found",
        robots: { index: false, follow: false },
        openGraph: { title: "Page not found", siteName: "PUBMAXX" },
      };
    }
    accountHasLeft = resolution?.status === "gone";
    if (resolution?.status === "live") {
      handle = normalizeHandle(resolution.currentHandle) || requestedHandle;
      canonicalVerified = true;
    }
  } catch {
    canonicalVerified = false;
  }

  const title = `@${handle}`;
  if (accountHasLeft) {
    const description =
      "This account has left. The handle is still reserved, but there is no live profile here any more.";

    return {
      title,
      description,
      robots: { index: false, follow: false },
      openGraph: {
        title,
        description,
        type: "profile",
        siteName: "PUBMAXX",
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
      },
    };
  }

  const description = `@${handle}'s pint passport on PUBMAXX. Their Pint Drops, saved venues, and the crawls they've walked.`;
  const url = `/u/${handle}`;

  return {
    title,
    description,
    ...(canonicalVerified
      ? {
          alternates: { canonical: url },
          robots: {
            index: true,
            follow: true,
            "max-image-preview": "large",
            googleBot: { index: true, follow: true, "max-image-preview": "large" },
          },
        }
      : { robots: { index: false, follow: false } }),
    openGraph: {
      title,
      description,
      ...(canonicalVerified ? { url } : {}),
      type: "profile",
      siteName: "PUBMAXX",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function ProfilePage({ params }: PageProps) {
  const requestedHandle = normalizeHandle((await params).handle);
  if (requestedHandle === YOU_SENTINEL) return <YouProfileClient />;
  if (
    requestedHandle &&
    requestedHandle !== YOU_SENTINEL &&
    publicProfileRouteWithholdsNotFound(requestedHandle)
  ) {
    // Status is decided in layout.tsx. This call still renders the not-found UI
    // if the page is reached another way.
    notFound();
  }
  if (requestedHandle && requestedHandle !== YOU_SENTINEL) {
    let resolution;
    try {
      resolution = await resolveHandle(requestedHandle);
    } catch {
      return <ProfilePageClient handle={requestedHandle} />;
    }
    if (!resolution) notFound();
  }
  return <ProfilePageClient handle={requestedHandle} />;
}
