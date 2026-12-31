// The whole venue follows these terms. Keep them visible above filtered drinks.
export const ukMenuNotices = new Map([
  ["venue-osm-w1304638032", "Red Squirrel Tapas says it is closed until spring 2027. It is taking advance bookings for groups of 10 to 20."],
  ["venue-osm-n307458935", "No food service from 12 December 2026 to 14 January 2027. Gift shopping only from 12 to 20 December. Last orders 90 minutes before closing. Reservations require a set menu. The menu lists a 10% dine-in fee and a 3% card fee."],
  ["venue-osm-n12346745734", "The café offers 5% off with a valid bus or train ticket for that day, or a bicycle helmet. The Circle Bar and kiosk are excluded. The file name mentions October 2027. The menu gives no effective date."],
  ["venue-osm-n6560893923", "Games cost £3 per person per hour. The cover charge applies to all weekend visitors and after 6pm on weekdays. Under-fives play free. Under-16s pay half. Before 6pm on weekdays, over-60s and members play free. Members otherwise pay half. Students pay half before 6pm on weekdays and all day Wednesday."],
  ["venue-osm-w1420197343", "The draught list shows Madri at £3 or £5 and Peroni at £3.50 or £5.50. The menu gives no sizes for these pairs. Ask before you order. Menu read 28 Dec 2026."],
  ["venue-osm-w1330452196", "Check hotel access and service times. “Pint (assumed)” means the menu gives no size. Ask if the drink comes in a bottle or on tap."],
  ["venue-osm-n6177292091", "Archived menu. The file says Winter 2024. Check prices with Munch before you visit."],
]);

// The amounts apply to a package or an upgrade. Never add them to the drinks list.
export const ukMenuExtras = new Map([
  ["venue-osm-n2423962789", {
    sourceUrl: "https://www.thepizzacafe.co.uk/wp-content/uploads/2026/04/Hard-Drinks-Menu.pdf",
    read: "2026-12-28",
    terms: "The mixers list shows soda water as free. Check availability with the café.",
    items: [
      { label: "Two cocktails", detail: "Mix and match every day from 4pm to 6pm.", amount: "£15\u00a0total" },
      { label: "Double any spirit", detail: "Add this to the price of a single.", amount: "£2\u00a0extra" },
    ],
  }],
  ["venue-osm-w1330452196", {
    sourceUrl: "https://theninesbangor.com/wp-content/uploads/2026/12/TheNines-Menu-A5-Oct26-Web.pdf",
    read: "2026-12-28",
    terms: "Each board includes red or white wine in a 125ml glass. Ask how many glasses you get and whether visitors can book.",
    items: [
      { label: "Cheese, crackers and chutney", detail: "For two with wine", amount: "£22.45 total" },
      { label: "Baked Camembert", detail: "For two with wine", amount: "£22.45 total" },
    ],
  }],
]);
