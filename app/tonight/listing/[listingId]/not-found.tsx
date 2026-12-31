import Link from "next/link";
import Screen from "@/components/ui/screen";

export default function NotFound() {
  return (
    <main className="pageWrap">
      <Screen title="Event not found" lede="It may have ended."
        primary={<Link href="/tonight">Back to Vibes</Link>} />
    </main>
  );
}
