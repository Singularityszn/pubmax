

export const REFUSED_MAP_COMMANDS = [
  "Next. Stop.", "Next, stop.", "Next‑stop please. Please stop.",
  "Map, not yet", "Map. Not yet.", "Show me the map, not yet",
  "Open the map. Not yet.", "Show me the map, hold off",
  "Do not show me the map", "Show me the map for the next stop. Not yet.",
  "Hold off show me the map", "Map. Stop.",
  "Show me the map. Please stop.", "Next stop. Please stop.",
  "Show me the map, please stop.", "Next stop, please stop.",
  "Show me the map. Could you please stop.", "Next stop. Could you please stop.",
  "Next stop please. Please stop.", "What's next tonight? Please stop.",
  "Show me the map. Actually, stop.",
  "Show me the map for the next stop please. Actually, stop.",
  "Show those pubs on the map. Actually, stop.",
  "Show The Harp on the map. Actually, stop.",
  "Please stop. Next stop please.", "Actually, stop. Show me the map.",
];

export function priceMapMetadataRequests(service: string): string[] {
  const metadata = "Show the map for any price you use";
  return [
    `${metadata}. ${service}`,
    `${service.replace(/[.!?]+$/, "")}.${metadata}.`,
    `${service.replace(/[.!?]+$/, "")}. ${metadata}.`,
  ];
}
