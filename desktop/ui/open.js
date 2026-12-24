// The computer can start before its Wi-Fi does, so this waits for the site and then opens it.
const page = decodeURIComponent(location.hash.slice(1));
const line = document.querySelector("p");

async function open() {
  try {
    await fetch(page, { mode: "no-cors", cache: "no-store" });
    location.replace(page);
  } catch {
    line.textContent = "No connection. We’ll keep trying.";
    setTimeout(open, 5000);
  }
}
open();
