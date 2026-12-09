import PalSheet from "@/components/pal/PalSheet";

// A link to /pal inside the app opens Pal as a sheet over the current screen.
// A fresh load of /pal renders app/pal/page.tsx, the full Pal page.
export default function PalSheetRoute() {
  return <PalSheet />;
}
