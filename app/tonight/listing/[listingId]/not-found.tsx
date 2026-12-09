import Link from "next/link";
import Screen from "@/components/ui/screen";

export default function NotFound() {
  return (
    <main className="pageWrap">
      <Screen title="This listing is no longer here" lede="It may have ended, or its time may not be listed."
        primary={<Link href="/tonight">Back to Vibes</Link>} />
    </main>
  );
}
