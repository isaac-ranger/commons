// What the page calls a place: what the house calls it (the picture's label for the after-rain room read
// "Ellis's Room", and "A stranger's house would show our brother's name"). The house's names come from its name book
// (base/place-names.json, which the rail and a visitor's page read too), handed to the page beside the plan in /api/house as
// `names`. The plan (house_layout.json) is the house's shape; its labels are never a place's name here. Where the house has no
// name for a place, the page says the place's id rather than make one up.

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");

/** A place's name as a sentence or a heading says it: "The kitchen", "After Rain". */
export function placeName(house, id) {
  const n = house?.names?.[id];
  return cap(typeof n === "string" && n ? n : String(id ?? ""));
}

/** A place's name on a tag in the picture, without its article, as the plan's tags were drawn ("The Lookout" was "Lookout"). */
export const tagName = (house, id) => cap(placeName(house, id).replace(/^the /i, ""));
