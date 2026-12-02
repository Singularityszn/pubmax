export function observeFirstPricedPin() {
  function isVisible(element) {
    if (!element?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0
      && rect.top < innerHeight && rect.left < innerWidth;
  }
  function check() {
    const visible = [...document.querySelectorAll('.mapEarlyButton')].some(isVisible);
    const probe = window.__pubmaxPaintedMapTapPoints;
    if (visible || (isVisible(document.querySelector('.maplibregl-canvas'))
      && typeof probe?.frame === 'function' && probe.frame().some((mark) => Number.isFinite(mark.priceGbp)))) {
      window.__speedFirstPricedPin = performance.now();
      return;
    }
    requestAnimationFrame(check);
  }
  requestAnimationFrame(check);
}
