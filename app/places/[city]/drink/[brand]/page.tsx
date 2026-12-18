import CityPintPage, { cityDrinkStaticParams, cityPintMetadata, type CityPintParams } from "@/components/city/CityPintPage";

// One beer in one UK city, published when three pubs list it as a pint.
// Prerendered like the city page above it.
export const dynamic = "force-static";
export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return cityDrinkStaticParams();
}

export function generateMetadata(props: CityPintParams) {
  return cityPintMetadata(props);
}

export default function Page(props: CityPintParams) {
  return <CityPintPage {...props} />;
}
