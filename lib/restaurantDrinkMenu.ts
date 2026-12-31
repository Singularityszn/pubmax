export const RESTAURANT_DRINK_PAGE_SIZE = 20;
export const RESTAURANT_DRINK_QUERY_LENGTH = 80;

export type RestaurantDrink = {
  name: string;
  pricePence: number;
  size: string | null;
  section: string;
  note: string | null;
  read: string;
};
export type RestaurantDrinkPage = { total: number; matches: number; items: RestaurantDrink[] };
