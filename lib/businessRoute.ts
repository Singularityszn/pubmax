export const BUSINESS_PATH = "/business";

/** True inside PubMaxx for Business, which shows none of the drinkers' app around it. */
export function isBusinessPath(pathname: string | null | undefined): boolean {
  return pathname === BUSINESS_PATH || Boolean(pathname?.startsWith(`${BUSINESS_PATH}/`));
}
