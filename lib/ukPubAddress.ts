// Operators' own address pages, checked 17 December 2026. Only fill a blank
// while the map still gives the same name to the same OSM object.
const reviewedAddresses = new Map<string, readonly [string, string]>([
  ["n10173740174", ["The Crown", "East Street, Turners Hill, RH10 4PT"]], // thecrownturnershill.co.uk
  ["n1305559336", ["The Crown", "2 The Square, Aldbourne, SN8 2DU"]], // thecrownaldbourne.co.uk
  ["n13084277944", ["Rose and Crown Pub", "Lea, Wiltshire, SN16 9PA"]], // roseandcrownatlea.co.uk
  ["n13088510760", ["The Rose", "Chelmsford Road, Brentwood, CM15 8RN"]], // theroseshenfield.co.uk
  ["n183077155", ["The Marten Inn", "98 Martin Street, Leicester, LE4 6EU"]], // paddysmarteninn.co.uk
  ["n251065002", ["The Bull", "1 Regent Street, Rolvenden, TN17 4PB"]], // thebullinnrolvenden.co.uk
  ["n309427771", ["The Pheasant", "Audley End, Gestingthorpe, CO9 3AU"]], // thepheasant.net
  ["n335447864", ["The Boot", "48 Park Road, Bracknell, RG12 2LU"]], // bootbracknell.com
  ["n412502285", ["Botany Bay Inn", "A31 Main Road, DT11 9ET"]], // thebotanybaydorset.co.uk
  ["n485656458", ["Bromley Arms", "Main Street, Fiskerton, NG25 0UL"]], // bromleyfiskerton.co.uk
  ["n6174539176", ["The Bull Inn", "High Street, Limpsfield, RH8 0DR"]], // thebullinnlimpsfield.com
  ["n6948346085", ["The Ship", "10 High St, Upavon, SN9 6EA"]], // theshipatupavon.com
  ["n697795138", ["Church House Inn", "Harberton, Totnes, TQ9 7SF"]], // churchhouseinnharberton.com
  ["n982344192", ["Old Market Inn", "Chapel St, Holsworthy, EX22 6AY"]], // oldemarketinn.co.uk
  ["w1017321143", ["The Castle Inn", "High Street, Combe Martin, EX34 0HS"]], // thecastleinncombemartin.co.uk
  ["w1103127227", ["New Inn at Mabe Cornwall", "Church Road, Mabe Burnthouse, TR10 9HN"]], // newinn-penryn.co.uk
  ["w1120554725", ["Oddfellows", "Moor End Road, Mellor, SK6 5PT"]], // oddfellowsmellor.com
  ["w126531318", ["Broom Tavern", "32 High Street, Broom, B50 4HL"]], // broomtavern.co.uk
  ["w141898371", ["The Bear Inn", "16 The Square, Stock, CM4 9LH"]], // thebearstock.com
  ["w169692528", ["The Viper", "Mill Green Rd, Mill Green, CM4 0PT"]], // thevipermillgreen.co.uk
  ["w187646031", ["Church House Inn", "Village Road, Marldon, TQ3 1SL"]], // churchhousemarldon.com
  ["w210683974", ["The Bell", "Main Road, Rettendon, Chelmsford, CM3 8DY"]], // rettendonbell.com
  ["w215499276", ["The Railway", "Station Hill, Curdridge, SO30 2DN"]], // therailwayinnbotley.com
  ["w216238896", ["Bell Inn", "Binton Rd, Welford-on-Avon, CV37 8EB"]], // thebellwelford.co.uk
  ["w220607166", ["The Crown", "14 Church Street, Fordham, CB7 5NJ"]], // crownfordham.pub
  ["w239360758", ["Robin Hood Inn", "Keighley Road, Pecket Well, Hebden Bridge, HX7 8QR"]], // robinhoodinnhebden.co.uk
  ["w309297927", ["The Malt House", "Tamworth Road, Kingsbury, B78 2DL"]], // malthousekingsbury.com
  ["w438784701", ["The Swan Inn", "1 Station Road, Whitacre Heath, B46 2JA"]], // theswanwhitacreheath.co.uk
  ["w439600511", ["The Globe Inn", "Station Rd, Shutta, Looe, PL13 1HN"]], // theglobeinnlooe.co.uk
  ["w59588522", ["Poachers", "Mill Lane, Sindlesham, RG41 5DF"]], // thepoachersgastropub.co.uk
  ["w681367581", ["Dunstan House Inn", "8/10 Love Lane, Burnham on Sea, TA8 1EU"]], // dunstanhouseinn.co.uk
  ["w684438339", ["The Fox", "Loxley, Warwickshire, CV35 9JS"]], // foxloxley.co.uk
  ["w868567289", ["New Inn", "St Owens Cross, Hereford, HR2 8LQ"]], // thenewinnherefordshire.co.uk
  ["w96049472", ["The Anchor Inn", "74 Loughborough Road, Hathern, LE12 5JB"]], // theanchorinnathathern.co.uk
]);

export function currentUkPubAddress(osmRef: string, address: string, mappedName: string): string {
  // Greene King lists 11-15 at /pubs/cheshire/watergates-bar/find-us.
  // Food Standards Agency 290737 confirms 11-13. No. 17 is Leche House.
  if (osmRef === "n5581329427" && mappedName === "Watergates Bar" &&
      address === "17, Watergate Street, Chester, CH1 2LB") {
    return "11-15 Watergate Street, Chester, CH1 2LB";
  }
  if (address.trim()) return address;
  // The New Inn operator and company 10769303 confirm this address.
  if (osmRef === "n429269516") return "21 Market Place, Hornsea, HU18 1AN";
  const match = reviewedAddresses.get(osmRef);
  return match && match[0] === mappedName ? match[1] : address;
}
