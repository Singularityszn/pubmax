const HTTP1_SHARD_READS = 4;
const MULTIPLEXED_SHARD_READS = 16;

/**
 * How many shard reads one loader keeps on the wire at once.
 *
 * HTTP/1.1 gives a browser six connections to a host, so four shard reads
 * leave room for every other request. HTTP/2 and HTTP/3 carry every request
 * on one connection, where a short queue only adds a round trip per batch.
 * A page whose protocol is unknown keeps the HTTP/1.1 limit.
 */
export function shardReadLimit(): number {
  const navigation = globalThis.performance?.getEntriesByType?.("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  const protocol = navigation?.nextHopProtocol;
  return protocol === "h2" || protocol === "h3" ? MULTIPLEXED_SHARD_READS : HTTP1_SHARD_READS;
}
