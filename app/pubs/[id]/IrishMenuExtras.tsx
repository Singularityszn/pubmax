import Link from "next/link";
import { formatMoneyPence } from "@/lib/formatGbp";
import { extraMenus, moreDublinBrunches, type ExtraMenu } from "@/lib/irishMenuExtras.server";
import styles from "./IrishMenuExtras.module.css";

type Item = ExtraMenu["items"][number];
const euro = (cents: number) => formatMoneyPence(cents, "EUR");
const date = new Intl.DateTimeFormat("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function measure(item: Item) {
  if (item.assumedPint) return "Pint (assumed)";
  return item.serving;
}

function readOn(sheet: ExtraMenu) {
  return <time dateTime={sheet.readAt.slice(0, 10)}>{date.format(new Date(sheet.readAt))}</time>;
}

function Tariff({ sheet }: { sheet: ExtraMenu }) {
  return (
    <table className={styles.tariff}>
      <caption>{sheet.terms}</caption>
      <thead><tr><th scope="col">{sheet.caption}</th><th scope="col">Day</th><th scope="col">Late</th></tr></thead>
      <tbody>
        {sheet.items.map((item) => (
          <tr key={item.label}>
            <th scope="row">
              {item.label}
              {(!item.serving || !item.label.replace(/ \(GF\)$/, "").endsWith(item.serving)) && <small>{measure(item) ?? "Size not listed"}</small>}
            </th>
            <td>{euro(item.minor)}</td>
            <td>{"night" in item && item.night !== undefined ? euro(item.night) : <small>No late price</small>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Choices({ items, bundle = false }: { items: Item[]; bundle?: boolean }) {
  return (
    <ul className={styles.choices}>
      {items.map((item) => {
        const size = measure(item) ?? (bundle ? null : "Size not listed");
        const note = "terms" in item && item.terms !== size ? item.terms : null;
        return (
          <li key={JSON.stringify([item.label, item.serving, item.category])}>
            <div>{item.label}{size && <small>{size}</small>}</div>
            <strong>{euro(item.minor)}</strong>
            {note && <p className="pubPage__note">{note}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function Archive({ sheet }: { sheet: ExtraMenu }) {
  const categories = new Set(sheet.items.map((item) => item.category));
  return (
    <>
      <p>{sheet.terms}</p>
      {[...categories].map((category) => {
        const drinks = sheet.items.filter((item) => item.category === category);
        return (
          <details key={category} className="pubPage__drinkGroup">
            <summary>{category.charAt(0).toUpperCase() + category.slice(1)} · {drinks.length}</summary>
            <Choices items={drinks} />
          </details>
        );
      })}
    </>
  );
}

function MenuSheet({ sheet }: { sheet: ExtraMenu }) {
  if (sheet.kind === "dayNight") return (
    <details className="pubPage__drinkGroup">
      <summary>{sheet.caption} · {sheet.items.length} drinks</summary>
      <p className="pubPage__note">Edition from the file name. Menu read {readOn(sheet)}.</p>
      <Tariff sheet={sheet} />
    </details>
  );
  return (
    <div className={styles.sheet}>
      <p className="pubPage__note">Menu read {readOn(sheet)}. {sheet.caption}</p>
      {sheet.kind === "archived" ? <Archive sheet={sheet} /> : (
        <>
          {sheet.terms && <p>{sheet.terms}</p>}
          <Choices items={sheet.items} bundle={sheet.kind === "package"} />
        </>
      )}
    </div>
  );
}

const headings = [
  ["package", "Deals and packages"],
  ["condition", "Drinks with conditions"],
  ["dayNight", "Earlier menus"],
  ["archived", "Archived bar menu"],
];

export function IrishMenuExtras({ id }: { id: string }) {
  const entries = extraMenus.filter((s) => s.venueId === id);
  if (!entries.length) return null;
  const nearby = moreDublinBrunches(id);
  return (
    <section className={styles.extras} data-menu-booklet="" aria-label="Menu details">
      {headings.map(([kind, title]) => {
        const group = entries.filter((sheet) => sheet.kind === kind);
        if (!group.length) return null;
        const count = group.reduce((n, sheet) => n + sheet.items.length, 0);
        return (
          <details key={kind} data-menu-part={kind} open={count <= 2}>
            <summary>{title}<span>{kind === "dayNight" ? "Two editions" : `${count} ${count === 1 ? "item" : "items"}`}</span></summary>
            {kind === "package" && <p>Each price covers the offer shown. Check availability before you go.</p>}
            {group.map((sheet) => <MenuSheet key={sheet.sourceUrl} sheet={sheet} />)}
          </details>
        );
      })}
      {nearby.length > 0 && (
        <nav className={styles.related} aria-label="More Dublin brunch menus">
          <span>More Dublin brunches</span>
          {nearby.map((item) => <Link key={item.id} href={`/pubs/${encodeURIComponent(item.id)}`} prefetch={false}>{item.name}</Link>)}
        </nav>
      )}
    </section>
  );
}
