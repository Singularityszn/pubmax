import CityPintPage, { cityPintMetadata, cityPintStaticParams, type CityPintParams } from "@/components/city/CityPintPage";

// The cheapest listed pints in one UK or Irish city or town outside London. Prerendered with no
// per-request read (proxy.ts CDN_CACHED_DOCUMENT_ROUTES). Only a place above
// the floor renders.
export const dynamic = "force-static";
export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return cityPintStaticParams();
}

export function generateMetadata(props: CityPintParams) {
  return cityPintMetadata(props);
}

export default function Page(props: CityPintParams) {
  return <CityPintPage {...props} />;
}
