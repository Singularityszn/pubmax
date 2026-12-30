const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

export default function StockDate({ day }: { day: string }) {
  return <time className="businessStockDate" dateTime={day}>{date.format(new Date(day))}</time>;
}
