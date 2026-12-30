import "server-only";

import type { UkPriceBundleRow } from "./ukPriceBundle";

// Each previous ID was a visible menu item at this outlet. Keep its score separate.
// The identifying fields belong to the surviving item. No former amount enters the menu.
type Rating = { id: string; name: string };
type Listing = [string, string, string | null, number, boolean, [string, string][]];
const references = new Map<string, Rating[]>();

function menu(venueId: string, url: string, date: string, publisher: string, entries: Listing[]) {
  for (const [category, label, size, price, assumed, earlier] of entries) {
    const key = JSON.stringify([venueId, url, date, publisher, category, label, size, price, assumed]);
    references.set(key, earlier.map(([id, name]) => ({ id, name })));
  }
}

export function keepIrishMenuRatings(row: UkPriceBundleRow) {
  if (row.lane !== "site-harvest" || row.menuOnly || row.priceColumn !== undefined || row.pintRatingCopies) return;
  const key = JSON.stringify([row.venueId, row.sourceUrl, row.observedAt, row.publisher, row.category,
    row.drinkLabel, row.servingSize ?? null, row.priceGbp, !!row.assumedPint]);
  const earlier = references.get(key);
  if (earlier) row.pintRatingCopies = earlier.map(({ id, name }) => ({ id, name }));
}

menu("venue-ie-w281772553", "https://www.theswanbar.com/whiskey-menu", "2026-12-29", "theswanbar.com", [
  ["whisky","Green Spot",null,11,false,[["drink-item-784791c384dab1a3","Green Spot"]]],
  ["whisky","Jameson Irish Whiskey",null,6.7,false,[["drink-item-0e982fbfad1a221f","Jameson"]]],
  ["whisky","Powers Gold Label",null,6.7,false,[["drink-item-ce6cfe04fbc35ce4","Powers"]]],
  ["whisky","Redbreast 12 Year Old",null,12,false,[["drink-item-c8d37b8c700bc7ec","Redbreast"]]],
]);

menu("venue-ie-n2860454401", "https://www.molloysdublin.com/menu", "2026-12-29", "molloysdublin.com", [
  ["beer","Molloys IPA","Pint",7.2,true,[["drink-item-67e9a396848002f6","Molloys IPA"]]],
  ["whisky","Mitchell & Sons Green Spot",null,9,false,[["drink-item-84b141e0916f1240","Green Spot"]]],
  ["whisky","Jameson",null,6.8,false,[["drink-item-4c25c1828ca02862","Jameson"]]],
  ["whisky","Powers",null,6.8,false,[["drink-item-e2932bf3c0ecf7d3","Powers"]]],
  ["whisky","Teeling Small Batch",null,6.5,false,[["drink-item-1f02b939dbd69c99","Teeling"]]],
  ["beer","Budweiser","Pint",7,true,[["drink-item-fd7dfe29dd7d3d09","Budweiser"]]],
  ["beer","Neck Oil","Pint",7,true,[["drink-item-834acd22fd408e82","Neck Oil"]]],
  ["beer","Tuborg","Pint",6,true,[["drink-item-d2e456620593b442","Tuborg"]]],
  ["beer","Heineken","Pint",7,true,[["drink-item-d0d8c0c67cd92626","Heineken"]]],
  ["other","Bulmers (draught)","Pint",7,true,[["drink-item-f65a010bdf93c0eb","Bulmers"]]],
  ["beer","Harp","Pint",7,true,[["drink-item-c4720508aac3c2e8","Harp"]]],
  ["beer","Galway Hooker Pale Ale","Pint",7,true,[["drink-item-8fb6e4f25089c652","Galway Hooker Pale Ale"]]],
  ["beer","Hop House 13","Pint",7,true,[["drink-item-e29445fcb37bb45c","Hop House 13"]]],
  ["beer","Smithwicks","Pint",6,true,[["drink-item-a5f7f661c567a741","Smithwicks"]]],
  ["beer","Guinness","Pint",6,true,[["drink-item-16c577fb6a59315b","Guinness"]]],
  ["beer","Moretti","Pint",7.2,true,[["drink-item-f646d7a93e7cc089","Moretti"]]],
  ["other","Orchard Thieves","Pint",7,true,[["drink-item-d1a20d50dadb21b0","Orchard Thieves"]]],
  ["beer","San Miguel","Pint",7.2,true,[["drink-item-a4b932c8c6507728","San Miguel"]]],
  ["alcohol-free","Koppabourg NA (cider)","Pint",7.2,true,[["drink-7rsysy","Koppabourg NA"]]],
]);

menu("venue-ie-n2860454401", "https://www.molloysdublin.com/menu", "2026-12-25T15:04:42.436Z", "molloysdublin.com", [
  ["soft-drink","7up",null,3.4,false,[["drink-item-26b1c5f8566da7d8","7Up"]]],
  ["soft-drink","Coke",null,3.4,false,[["drink-item-7081c93c8874719c","Coca-Cola"]]],
  ["soft-drink","Lucozade",null,4,false,[["drink-item-8d25833af022131a","Lucozade"]]],
  ["soft-drink","Red Bull",null,5.5,false,[["drink-item-814f95a3c7ab9883","Red Bull"]]],
]);

menu("venue-ie-n12178058608", "https://clontarfcastle.ie/dining/knights-bar", "2026-12-29", "clontarfcastle.ie", [
  ["wine","Abadía de San Campio Albariño","175ml glass",12.9,false,[["drink-i8vl2o","Abadía de San Campio Albariño"]]],
  ["wine","Cheval Imperial Chardonnay","175ml glass",9.4,false,[["drink-z0j47s","Cheval Imperial Chardonnay"]]],
  ["wine","Cheval Imperial Merlot","175ml glass",9.4,false,[["drink-1hgf3lk","Cheval Imperial Merlot"]]],
  ["wine","Château Pascaud","175ml glass",12.9,false,[["drink-1sshbg4","Château Pascaud"]]],
  ["wine","Domaine Montrose Viognier","175ml glass",11.6,false,[["drink-1dfj6l2","Domaine Montrose Viognier"]]],
  ["wine","Les Jamelles Pinot Noir","175ml glass",11.6,false,[["drink-15bt0f2","Les Jamelles Pinot Noir"]]],
  ["wine","Long Row Shiraz","175ml glass",9,false,[["drink-4cavs6","Long Row Shiraz"]]],
  ["wine","Maison Les Prunelles","175ml glass",9.5,false,[["drink-2lf3qa","Maison Les Prunelles"]]],
  ["wine","Marques de Plata Macabeo Sauvignon Blanc","175ml glass",8.7,false,[["drink-1g5g154","Marques de Plata Macabeo Sauvignon Blanc"]]],
  ["wine","Marques de Plata Tempranillo","175ml glass",8.7,false,[["drink-1iulu77","Marques de Plata Tempranillo"]]],
  ["wine","Rabbit Island Sauvignon Blanc","175ml glass",10.6,false,[["drink-14o7f7m","Rabbit Island Sauvignon Blanc"]]],
  ["wine","Santa Ana Malbec","175ml glass",10,false,[["drink-1rgv6p0","Santa Ana Malbec"]]],
  ["wine","Terre Forti Pinot Grigio","175ml glass",9,false,[["drink-13zv8wa","Terre Forti Pinot Grigio"]]],
  ["wine","Viña Eguía Rioja Crianza","175ml glass",11.2,false,[["drink-ozd6u6","Viña Eguía Rioja Crianza"]]],
  ["beer","Heineken","Pint",7.5,true,[["drink-item-3f478624abb33384","Heineken"]]],
  ["beer","Rockshore","Pint",7.5,true,[["drink-item-bf4259855c2d0165","Rockshore"]]],
  ["beer","5 Lamps","Pint",7.5,true,[["drink-item-36db63e3ebe192c3","5 Lamps"]]],
  ["beer","Birra Moretti","Pint",8.5,true,[["drink-item-3b45074f657c1f2f","Birra Moretti"]]],
  ["beer","Carlsberg","Pint",7.5,true,[["drink-item-be9a57e05ac13640","Carlsberg"]]],
  ["beer","Coors Light","Pint",7.5,true,[["drink-item-44af027b369ab65b","Coors Light"]]],
  ["beer","Guinness","Pint",7,true,[["drink-item-6e6787a971748289","Guinness"]]],
  ["beer","Madri","Pint",8.2,true,[["drink-item-da6a9e1e8d916efe","Madri"]]],
  ["beer","Murphy's","Pint",7.2,true,[["drink-item-cbbe26ca1fe4d1aa","Murphy's"]]],
  ["beer","Smithwick's Red","Pint",7,true,[["drink-item-09a4f17305bbec53","Smithwick's Red"]]],
  ["other","Orchard Thieves Draught","Pint",7.5,true,[["drink-item-c1a9dcb58cb83315","Orchard Thieves Draught"],["drink-item-4f849518d9d86778","Orchard Thieves"]]],
  ["soft-drink","Red Bull",null,6,false,[["drink-item-387092e91d84a0c9","Red Bull"]]],
  ["wine","Spumante Prosecco","Glass",12,false,[["drink-gzqska","Spumante Prosecco, Glass"],["drink-item-741cac6b2a711ccb","Prosecco"]]],
  ["beer","Hope - Pass If You Can","Pint",8.5,true,[["drink-item-f372a639fdb94619","Hope - Pass If You Can"]]],
]);

menu("venue-ie-n10699763484", "https://www.cabracastle.com/uploads/documents/2026_Drinks_Menu.pdf", "2026-12-29", "cabracastle.com", [
  ["whisky","Black Bush","35.5ml",8.5,false,[["drink-1jusiwd","Black Bush"]]],
  ["whisky","Bushmills","35.5ml",6.7,false,[["drink-yq3w9r","Bushmills"]]],
  ["whisky","Bushmills 10 Yrs","35.5ml",12,false,[["drink-bk67kk","Bushmills 10 Yrs"]]],
  ["rum","Bacardi 8yrs","35.5ml",10,false,[["drink-mqh27v","Bacardi 8yrs"]]],
  ["rum","Bacardi Carta Blanca","35.5ml",6.8,false,[["drink-3lywp9","Bacardi Carta Blanca"]]],
  ["rum","Bacardi Carta Fuego","35.5ml",8.5,false,[["drink-bh06em","Bacardi Carta Fuego"]]],
  ["whisky","Black & White","35.5ml",7,false,[["drink-192le7u","Black & White"]]],
  ["whisky","Glenmorangie 10Yrs","35.5ml",13.5,false,[["drink-w1l3qp","Glenmorangie 10Yrs"]]],
  ["whisky","Haig","35.5ml",7.7,false,[["drink-8hxnkx","Haig"]]],
  ["rum","Havana Club 3yrs","35.5ml",8,false,[["drink-1nm7qpt","Havana Club 3yrs"]]],
  ["rum","Havana Club 7yrs","35.5ml",11,false,[["drink-ffote5","Havana Club 7yrs"]]],
  ["whisky","J Walker Black","35.5ml",10.5,false,[["drink-13mj2nl","J Walker Black"]]],
  ["whisky","J Walker Red","35.5ml",7.5,false,[["drink-1kso1ct","J Walker Red"]]],
  ["whisky","Teachers","35.5ml",7.5,false,[["drink-1ebe4v9","Teachers"]]],
  ["other","Tequila Olmeca","35.5ml",6.8,false,[["drink-gl0xdz","Tequila Olmeca"]]],
  ["other","Tequila Rose","35.5ml",6.8,false,[["drink-1y6pi2p","Tequila Rose"]]],
  ["whisky","Cabra Castle Whiskey","35.5ml",7,false,[["drink-1j5dnzh","Cabra Castle Whiskey"]]],
  ["whisky","Connemara","35.5ml",8.5,false,[["drink-107em58","Connemara"]]],
  ["other","Hot Whiskey",null,8,false,[["drink-v3za8e","Hot Whiskey"]]],
  ["whisky","Jameson","35.5ml",6.5,false,[["drink-f4xxaj","Jameson"]]],
  ["whisky","Paddy","35.5ml",6.5,false,[["drink-t3nbqc","Paddy"]]],
  ["whisky","Powers","35.5ml",6.5,false,[["drink-908fio","Powers"]]],
  ["whisky","Powers John’s Lane","35.5ml",13.5,false,[["drink-uzjvh","Powers John’s Lane"]]],
  ["whisky","Powers Three Swallow","35.5ml",9.5,false,[["drink-19ejzkf","Powers Three Swallow"]]],
  ["whisky","Slane Whiskey","35.5ml",9.4,false,[["drink-oo85j7","Slane Whiskey"]]],
]);

menu("venue-ie-w80567253", "https://www.thechurch.ie/wp-content/uploads/2026/09/Full-Drinks-Menu-September-2026-V-2-1.pdf", "2026-12-29", "thechurch.ie", [
  ["beer","Corona","330ml bottle",7.55,false,[["drink-item-2ee229196ef0ecf9","Corona"]]],
]);

menu("venue-ie-n598519953", "https://theeagle.ie/", "2026-12-29", "theeagle.ie", [
  ["other","Bulmers","Pint Bottle",7.8,false,[["drink-item-911b56a8600ccd88","Bulmers"]]],
]);

menu("venue-ie-n12170327422", "https://theshelbourne.com/wp-content/uploads/2026/11/No27-Bar-And-Lounge-Winter-Drinks-Menu-2026.pdf", "2026-12-29", "theshelbourne.com", [
  ["gin","Hendricks, Scotland",null,10.5,false,[["drink-item-6d613aabaeac960b","Hendrick's Gin"]]],
  ["whisky","Green Spot",null,13,false,[["drink-item-ad02002bf159528b","Green Spot"]]],
  ["whisky","Jameson",null,9,false,[["drink-item-a500577761b43e57","Jameson"]]],
  ["whisky","Powers Three Swallows",null,10,false,[["drink-item-800d65bc7888fb1c","Powers"]]],
  ["whisky","Redbreast 12",null,14,false,[["drink-item-8aee88c41e850c24","Redbreast"]]],
]);

menu("venue-ie-n10001219786", "https://www.mcmunns.com/restaurant/drinks/", "2026-12-29", "mcmunns.com", [
  ["whisky","Jameson",null,4.5,false,[["drink-item-2883870fd14360ef","Jameson"]]],
]);

menu("venue-ie-w279140841", "https://www.odonoghues.ie/attachment/_843172b4518ad7f8_en_o_donoghues_drinks_list_jan2026.pdf", "2026-12-29", "odonoghues.ie", [
  ["gin","Hendricks","33.5ml",8.7,false,[["drink-item-65ecafd57b522b35","Hendrick's Gin"]]],
  ["whisky","Green Spot","33.5ml",15,false,[["drink-item-70d7bf897cc496e9","Green Spot"]]],
  ["whisky","Jameson","33.5ml",8,false,[["drink-item-d49d57f51f717cd5","Jameson"]]],
  ["whisky","Powers","33.5ml",7.5,false,[["drink-item-f0e68986d7539ce6","Powers"]]],
  ["whisky","Redbreast 15yo","33.5ml",25,false,[["drink-item-d24b408278671762","Redbreast"]]],
  ["whisky","Teeling Small Batch","33.5ml",9,false,[["drink-item-339ca53682ae3b16","Teeling"]]],
]);

menu("venue-ie-n12178058608", "https://clontarfcastle.ie/dining/knights-bar", "2026-12-25T14:37:34.508Z", "clontarfcastle.ie", [
  ["cocktail","Whiskey Sour",null,14.5,false,[["drink-item-910f9697c4afb3f7","Whiskey Sour"]]],
  ["gin","Hendrick's",null,9,false,[["drink-item-3ecec80c9138c7ec","Hendrick's Gin"]]],
  ["gin","Dingle Gin",null,7.3,false,[["drink-item-3077b9287b939f08","Dingle Spirit"]]],
  ["whisky","Green Spot",null,12.5,false,[["drink-item-ecaf2c82bdac55e2","Green Spot"]]],
  ["whisky","Redbreast 12yr",null,12.5,false,[["drink-item-2f2eb8938616a273","Redbreast"]]],
  ["whisky","Teeling Small Batch",null,7.5,false,[["drink-item-c0de1b7b28fa7f5b","Teeling"]]],
  ["soft-drink","Coke",null,4.2,false,[["drink-item-6617a996a6e5a376","Coca-Cola"]]],
]);

menu("venue-ie-w270968057", "https://davybyrnes.com/drinks-menu/", "2026-12-25T14:40:24.455Z", "davybyrnes.com", [
  ["cocktail","Aperol Spritz",null,13.5,false,[["drink-item-ee782ae03fd92f40","Aperol Spritz"]]],
  ["cocktail","Espresso Martini",null,14.5,false,[["drink-item-22b49b37aa4d1017","Espresso Martini"]]],
  ["cocktail","Margarita",null,14,false,[["drink-item-a1f7ad833fd58fe3","Margarita"]]],
  ["cocktail","Old Fashioned",null,15,false,[["drink-item-284e37399f3e0119","Old Fashioned"]]],
  ["soft-drink","Coca Cola",null,3.7,false,[["drink-item-525e8301797f38e1","Coca-Cola"]]],
  ["soft-drink","Lucozade",null,3.7,false,[["drink-item-e3b87835a4e62195","Lucozade"]]],
]);

menu("venue-ie-w270968057", "https://davybyrnes.com/drinks-menu/", "2026-12-29", "davybyrnes.com", [
  ["other","Bulmers","Pint bottle",7.5,false,[["drink-item-cd7bdeeb26ff3c4b","Bulmers"]]],
  ["soft-drink","Fever Tree Tonic",null,4,false,[["drink-item-a39edcd6ed7d51b6","Fever-Tree Tonic"]]],
  ["soft-drink","Sparkling Water","330ml",3.7,false,[["drink-1izkkep","330ml Sparkling Water"]]],
  ["soft-drink","Still Water","330ml",3.7,false,[["drink-l8dh9q","330ml Still Water"]]],
  ["soft-drink","Sparkling Water","750ml",6.9,false,[["drink-49frij","750ml Sparkling Water"]]],
  ["soft-drink","Still Water","750ml",6.9,false,[["drink-r56iog","750ml Still Water"]]],
]);

menu("venue-ie-n14385954349", "https://www.lockeliving.com/getmedia/8fd3c4cc-9906-43a5-aa94-b2054c6ae097/Beckett_Drink-Menu-105x297mm__210726__WEB-(1).pdf", "2026-12-29", "lockeliving.com", [
  ["beer","Heineken","330ml bottle",7,false,[["drink-item-5fe63a7c2cac125c","Heineken"]]],
  ["beer","Peroni Nastro Azzurro","330ml bottle",7,false,[["drink-item-f97c694e83be492e","Peroni"]]],
  ["cocktail","Espresso Martini",null,14,false,[["drink-item-8ec01bd94b8a9039","Espresso Martini"]]],
  ["cocktail","Margarita",null,14,false,[["drink-item-d9846919ed2bea79","Margarita"]]],
  ["cocktail","Mojito",null,14,false,[["drink-item-ad04007f273a335f","Mojito"]]],
  ["cocktail","Old Fashioned",null,14.5,false,[["drink-item-2497a0675a3b1a47","Old Fashioned"]]],
  ["cocktail","Pornstar Martini",null,14,false,[["drink-item-21a115160534f776","Pornstar Martini"]]],
  ["gin","Dingle Gin","35.5ml",7.5,false,[["drink-item-42ea5edf680eda3f","Dingle Spirit"]]],
  ["whisky","Redbreast 12-Year-Old","35.5ml",12.5,false,[["drink-item-4a7998d24aacfab2","Redbreast"]]],
  ["whisky","Teeling Small Batch","35.5ml",9,false,[["drink-item-e1e4ba667922c346","Teeling"]]],
  ["soft-drink","Coca-Cola","200ml",3.75,false,[["drink-item-5a27c2774f40e5d7","Coca-Cola"]]],
  ["soft-drink","Red Bull","250ml",4.5,false,[["drink-item-cabc6880558921e0","Red Bull"]]],
]);

menu("venue-ie-n1722820658", "https://www.pclarkesbar.ie/menus/", "2026-12-25T15:11:16.776Z", "pclarkesbar.ie", [
  ["coffee","Cafe Latte",null,3,false,[["drink-izmysf","Latte"]]],
]);

menu("venue-ie-n5155648422", "https://marketbar.ie/our-menus/", "2026-12-25T15:01:25.310Z", "marketbar.ie", [
  ["cocktail","Aperol Spritz",null,14.5,false,[["drink-item-cf97c439a0711d19","Aperol Spritz"]]],
  ["cocktail","Cosmopolitan",null,14.5,false,[["drink-item-6d2a6fc6d7055326","Cosmopolitan"]]],
  ["cocktail","Margarita",null,14.5,false,[["drink-item-0833f8a2a6c7fd82","Margarita"]]],
  ["cocktail","Mojito",null,14.5,false,[["drink-item-ef709372126cec52","Mojito"]]],
  ["cocktail","Negroni",null,14.5,false,[["drink-item-5a79ba6c6bc8574c","Negroni"]]],
  ["cocktail","Old Fashioned",null,14.5,false,[["drink-item-15fa5600958e6d60","Old Fashioned"]]],
  ["cocktail","Pornstar Martini",null,14.5,false,[["drink-item-eae7593bbadae29b","Pornstar Martini"]]],
]);

menu("venue-ie-w252812519", "https://memas.ie/wp-content/uploads/2026/05/Memas-Menu-2026.pdf", "2026-12-29", "memas.ie", [
  ["wine","CABERNET SAUVIGNON","Glass",7.8,false,[["drink-1pyye7n","CABERNET SAUVIGNON"]]],
  ["wine","PINOT GRIGIO","Glass",7.8,false,[["drink-wces6w","PINOT GRIGIO"]]],
  ["other","HOLLOWS & FENTIMANS","Bottle",8.5,false,[["drink-1qhygqt","HOLLOWS & FENTIMANS"]]],
  ["beer","AMBUSH","Pint",7.9,true,[["drink-19t1npa","AMBUSH"]]],
  ["beer","Asahi","Pint",7.9,true,[["drink-item-b45fc82b8c1aaf8b","Asahi"]]],
  ["beer","Beamish","Pint",7.1,true,[["drink-item-1488a350ed2d9db0","Beamish"]]],
  ["beer","Birra Moretti","Pint",7.9,true,[["drink-item-09527cdb39dd1d3b","Birra Moretti"]]],
  ["beer","Blue Moon","Pint",7.9,true,[["drink-item-a8e87d34040ac994","Blue Moon"]]],
  ["beer","Coors Light","Pint",7.5,true,[["drink-item-5230f7871518cc67","Coors Light"]]],
  ["beer","Lagunitas IPA","Pint",7.9,true,[["drink-item-cb10d2c1e41f6721","Lagunitas IPA"]]],
  ["beer","Madrí","Pint",7.9,true,[["drink-item-1e75cdae7d102f8e","Madrí"]]],
  ["beer","Rockshore Lager","Pint",7.5,true,[["drink-item-dddb292c101da08c","Rockshore Lager"]]],
  ["beer","Lindeman’s Kriek","Pint",7.6,true,[["drink-item-112e9bfdb7f13e9d","Lindeman’s Kriek"]]],
  ["beer","Blue Ghost Pilsner","Pint",7.9,true,[["drink-item-df7840fd9f109c5d","Blue Ghost Pilsner"]]],
  ["beer","Guinness","Pint",7.1,true,[["drink-item-be8cc24d256cd02d","Guinness"]]],
  ["beer","Heineken","Pint",7.5,true,[["drink-item-5772cc989045d0f8","Heineken"]]],
  ["beer","Neck Oil","Pint",7.9,true,[["drink-item-d97488005574b260","Neck Oil"]]],
  ["beer","Smithwick's","Pint",7.1,true,[["drink-item-a1c51bd6ac64bdb6","Smithwick's"]]],
]);

menu("venue-ie-n9238631400", "https://idlewilddublin.com/", "2026-12-29", "idlewilddublin.com", [
  ["cocktail","APEROL SPRITZ",null,14.5,false,[["drink-1vza0av","APEROL SPRITZ"],["drink-item-303b770908c7f669","Aperol Spritz"]]],
  ["cocktail","HUGO SPRITZ",null,14.5,false,[["drink-1dru1wr","HUGO SPRITZ"]]],
  ["cocktail","MARGARITA",null,14.5,false,[["drink-ipafd4","MARGARITA"],["drink-item-fcf3db72c56197d2","Margarita"]]],
  ["cocktail","MOJITO",null,14.5,false,[["drink-124opay","MOJITO"],["drink-item-604eba22318b5c82","Mojito"]]],
  ["cocktail","NEGRONI",null,14.5,false,[["drink-1xlzb5a","NEGRONI"],["drink-item-f68c3a3cc4865e9c","Negroni"]]],
  ["cocktail","OLD FASHIONED",null,14.5,false,[["drink-16m73q","OLD FASHIONED"],["drink-item-045d7f90bba88770","Old Fashioned"]]],
  ["cocktail","PALOMA’S INFERNO",null,14.5,false,[["drink-1wyedg7","PALOMA’S INFERNO"]]],
  ["cocktail","PORNSTAR MARTINI",null,14.5,false,[["drink-18o5g7v","PORNSTAR MARTINI"],["drink-item-7009ccab5b91b98b","Pornstar Martini"]]],
  ["gin","BEEFEATER 24",null,7.8,false,[["drink-sa3wpb","BEEFEATER 24"]]],
  ["gin","DINGLE GIN",null,8.1,false,[["drink-1gdcebp","DINGLE GIN"],["drink-item-3c61861cf73e657c","Dingle Spirit"]]],
  ["gin","DRUMSHANBO GUNPOWDER",null,8.3,false,[["drink-3mu8de","DRUMSHANBO GUNPOWDER"],["drink-item-a1c6207411262cd4","Drumshanbo Gunpowder Gin"]]],
  ["gin","GLENDALOUGH GIN",null,7.8,false,[["drink-11bn2qu","GLENDALOUGH GIN"]]],
  ["gin","HENDRICKS",null,8,false,[["drink-122lxw3","HENDRICKS"],["drink-item-385a04f009d594d0","Hendrick's Gin"]]],
  ["gin","MALFY CON ROSA",null,7.6,false,[["drink-bmrm8c","MALFY CON ROSA"]]],
  ["gin","METHOD & MADNESS",null,8.3,false,[["drink-t275bc","METHOD & MADNESS"]]],
  ["gin","MONKEY",null,11.5,false,[["drink-eeitf5","MONKEY"]]],
  ["gin","TANQUERAY",null,7.6,false,[["drink-1kw6ylu","TANQUERAY"]]],
  ["cocktail","MIMOSA",null,10,false,[["drink-pydo8","MIMOSA"]]],
]);

menu("venue-ie-n4249403390", "https://www.housedublin.ie/menus/", "2026-12-29", "housedublin.ie", [
  ["wine","Domaine Delsol - Picpoul de Pinet","Glass",10.5,false,[["drink-mfxi4","Domaine Delsol Gl:"]]],
  ["wine","Don David - Malbec","Glass",12,false,[["drink-1vcsc39","Don David Gl:"]]],
  ["wine","Gabriella - Pinot Grigio","Glass",10,false,[["drink-bvf8ej","Gabriella Gl:"]]],
  ["wine","Gabriella Rosé - Pinot Grigio","Glass",11,false,[["drink-l070tc","Gabriella Rosé Gl:"]]],
  ["wine","Il Portone - Montepulciano","Glass",11.5,false,[["drink-lrityg","Il Portone Gl:"]]],
  ["wine","Mas La Chevaliere - Cabernet Sauvignon","Glass",10.5,false,[["drink-1f1cb5e","Mas La Chevaliere Gl:"]]],
  ["wine","Morgan Bay - Chardonnay","Glass",11.5,false,[["drink-m6zea8","Morgan Bay Gl:"]]],
  ["wine","Old Coach Road - Sauvignon Blanc","Glass",12.5,false,[["drink-k9ttc7","Old Coach Road Gl:"]]],
  ["wine","Prosecco Frizzante, Glera, Massotina","Glass",11.5,false,[["drink-bdkjx3","Prosecco Frizzante, Glera, Massotina Gl:"]]],
  ["wine","Viña Eguía - Rioja Crianza","Glass",11.5,false,[["drink-1apq606","Viña Eguía Gl:"]]],
  ["cocktail","Let's Go Dancing",null,15,false,[["drink-13gg24x","Let'S Go Dancing"]]],
  ["cocktail","All Seasons",null,16,false,[["drink-vguq64","All Seasons"]]],
  ["cocktail","Cloud Nine",null,16,false,[["drink-ioykqw","Cloud Nine"]]],
  ["cocktail","Against The Grain",null,16,false,[["drink-hmk548","Against The Grain"]]],
  ["cocktail","Old Panama",null,16,false,[["drink-13sxedm","Old Panama"]]],
  ["cocktail","Three Sheets",null,15,false,[["drink-h7i9x","Three Sheets"]]],
]);

menu("venue-ie-w283771391", "https://bleedinghorse.ie/drinks-menu/", "2026-12-29", "bleedinghorse.ie", [
  ["beer","Heineken","330ml bottle",6.4,false,[["drink-item-5db9c67a0f3f225a","Heineken 330ml"]]],
  ["beer","Peroni GF","330ml bottle",5.9,false,[["drink-item-e82a2949d8c433a9","Peroni GF 330ml"]]],
  ["alcohol-free","Carlsberg 0.0","330ml",6.4,false,[["drink-vzc1a3","Carlsberg 0.0 330ml"]]],
  ["alcohol-free","Heineken 0.0","330ml",6.4,false,[["drink-1rplivb","Heineken 0.0 330ml"]]],
  ["whisky","Glendalough Single Grain Calvados XO Cask Finish",null,7.8,false,[["drink-item-b7413607f20b9467","Glendalough Single Grain Calvados XO Cask Finish"]]],
  ["whisky","Jameson Stout Edition",null,8,false,[["drink-item-477857396b38f899","Jameson Stout Edition"]]],
  ["other","Smirnoff Ice","330ml",6.5,false,[["drink-13xu7cn","Smirnoff Ice 330ml"]]],
]);
