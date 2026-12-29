import { canViewOnPublicSurface, type PintDrop, type ViewerContext } from "@/lib/pintDrops";

/**
 * The drops this viewer may see on a public surface. `canViewOnPublicSurface`
 * decides each drop. This function decides only when to read the follow lists
 * of a viewer who has not read them: when the rule hides at least one drop
 * without them. A follow list can show a drop and can never hide one, so a
 * set the rule already shows in full is the same set with the lists.
 */
export async function publicSurfaceDrops<T extends PintDrop>(
  drops: readonly T[],
  viewer?: ViewerContext,
): Promise<T[]> {
  const followLists = viewer?.followLists;
  const hidesOne = followLists && !drops.every((drop) => canViewOnPublicSurface(drop, viewer));
  const reader = hidesOne ? await followLists() : viewer;
  return drops.filter((drop) => canViewOnPublicSurface(drop, reader));
}
