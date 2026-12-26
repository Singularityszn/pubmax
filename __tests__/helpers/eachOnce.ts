/**
 * Pairs two lists so that every value of both appears at least once. A test
 * table that multiplies its lists repeats the same branches many times over.
 */
export function eachOnce<A, B>(left: readonly A[], right: readonly B[]): Array<[A, B]> {
  return Array.from({ length: Math.max(left.length, right.length) }, (_, index) => [
    left[index % left.length]!, right[index % right.length]!,
  ]);
}
