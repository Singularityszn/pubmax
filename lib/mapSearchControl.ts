/** The map's own search control on this screen: the toolbar field, or the phone's search button. */
export const mapSearchControl = () => [...document.querySelectorAll<HTMLElement>(".mapTopSearchTrigger, .mapToolbar input")]
  .find((element) => element.getClientRects().length > 0) ?? null;
