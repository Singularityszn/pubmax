import JsonLd from "@/components/seo/JsonLd";
import { getCity, type CityId } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { SITE_WEBSITE_ID } from "@/lib/siteJsonLd";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

export default function CityMapIdentity({ cityId, nonce }: { cityId: CityId; nonce?: string }) {
  const city = getCity(cityId).displayName;
  const url = `${PRODUCTION_SITE_ORIGIN}${cityMapShareUrl(cityId)}`;
  const name = `${city} pub map`;
  return (
    <JsonLd nonce={nonce} data={{
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": `${url}#webpage`,
      url,
      name,
      isPartOf: { "@id": SITE_WEBSITE_ID },
      mainEntity: {
        "@type": "Map",
        "@id": `${url}#map`,
        name,
        url,
        spatialCoverage: { "@type": "Place", name: city },
      },
    }} />
  );
}
