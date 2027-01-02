// Plain ESM, so the fetch script, the reader and the Next config share one path.

/** Repo-relative path, as the reader joins it to process.cwd(). */
export const UK_HOTELS_FILE = "data/osm/uk/uk_hotels.json";

/** The same file as Next's outputFileTracingIncludes spells it. */
export const UK_HOTELS_TRACING_INCLUDE = `./${UK_HOTELS_FILE}`;
