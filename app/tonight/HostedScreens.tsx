"use client";

import dynamic from "next/dynamic";

export const HostedNights = dynamic(() => import("./HostedNights"));
export const Unsubscribe = dynamic(() => import("./Unsubscribe"));
export const ListingImport = dynamic(() => import("./listing/[listingId]/ListingImport"));
