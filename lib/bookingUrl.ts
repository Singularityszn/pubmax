import { firstHttp } from "@/lib/httpUrl";

/** Some imported booking fields are Google Images shares. Keep looking for a real link. */
export function firstBookingUrl(...candidates: Array<string | undefined | null>): string {
  for (const candidate of candidates) {
    const href = firstHttp(candidate);
    if (href && new URL(href).hostname.replace(/\.$/, "") !== "images.app.goo.gl") return href;
  }
  return "";
}
