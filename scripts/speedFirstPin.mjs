export function observeFirstPricedPin() {
  try {
    const observer = new PerformanceObserver((list) => {
      const price = list.getEntries().find((entry) => entry.identifier === "map-first-price");
      if (price) {
        window.__speedEarlyHtmlPrice = price.startTime;
        observer.disconnect();
      }
    });
    observer.observe({ type: "element", buffered: true });
  } catch {
    // Element Timing is not available in every browser.
  }
  window.addEventListener("pubmax:priced-pin-painted", () => {
    const mark = performance.getEntriesByName("pubmax:priced-pin-painted", "mark").at(-1);
    window.__speedFirstPricedPin = mark?.startTime ?? performance.now();
  }, { once: true });
}
