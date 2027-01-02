// The words a hotel is found by. The list builder and the search must cut text the same way.

/** @param {string} value @returns {string[]} */
export function hotelWords(value) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['’]/g, "").replace(/&/g, " and ").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
