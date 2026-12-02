export function observeFirstPricedPin() {
  function check() {
    const visible = [...document.querySelectorAll('.mapEarlyButton')].some((button) => {
      if (!button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      const rect = button.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0
        && rect.top < innerHeight && rect.left < innerWidth;
    });
    const probe = window.__pubmaxPaintedMapTapPoints;
    if (visible || (typeof probe === 'function' && probe().some((mark) => Number.isFinite(mark.priceGbp)))) {
      window.__speedFirstPricedPin = performance.now();
      return;
    }
    requestAnimationFrame(check);
  }
  requestAnimationFrame(check);
}
