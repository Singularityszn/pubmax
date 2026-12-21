/** The live region must already exist when the reader starts typing. */
export default function MapSearchStatus({ message }: { message: string }) {
  return (
    <p
      className="mapSearchSuggestLive sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="map-search-no-results-live"
    >
      {message}
    </p>
  );
}
