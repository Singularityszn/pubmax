// The format tells us how to compare a code. Only a recorded address locates a pub.
export function pubPostalCode(value) {
  if (typeof value !== "string") return null;
  const text = value.trim().toUpperCase();
  const ie = /^([AC-FHKNPRTV-Y]\d{2}|D6W)\s*([0-9AC-FHKNPRTV-Y]{4})$/.exec(text);
  const parts = ie ?? /^([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})$/.exec(text)
    ?? /^(GIR)\s*(0AA)$/.exec(text);
  return parts ? { country: ie ? "ie" : "uk", area: parts[1], code: parts[1] + " " + parts[2] } : null;
}
