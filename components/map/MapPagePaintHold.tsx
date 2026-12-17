// A MAP DOCUMENT PAINTS ITS PAGE, NOT THE LOADING SHELL FIRST.
//
// The map page streams inside the route's loading boundary (app/map/loading.tsx),
// so the document carries the loading shell, then the page in a hidden segment
// that an inline script reveals. Once a frame has painted, React reveals that
// segment no sooner than 300 ms later. A cold phone painted the loading shell
// first in most visits, and the opening prices arrived 300 ms after it.
//
// The head link tells the browser not to paint before it has parsed the marker,
// which is the last element of the page. The reveal script follows the marker.
// When the browser runs that script before its next frame, the first frame is
// the page. When a frame comes first, the visit paints as before. A browser
// without `rel="expect"` also paints as before. A document with no marker
// paints when its parse ends.

const MAP_PAGE_PARSED_ID = "map-page-parsed";

/** In the map layout. React moves the link to the document head. */
export function MapPagePaintHold() {
  return <link rel="expect" href={`#${MAP_PAGE_PARSED_ID}`} blocking="render" />;
}

/** The last element a map page renders. */
export function MapPageParsed() {
  return <span id={MAP_PAGE_PARSED_ID} hidden />;
}
