/**
 * OWNER CONFIG
 * Change these placeholders before guests rely on the wording.
 * The landing page, the texts, and the staff screen all read this file.
 * They are not a promise printed on the menu until you set them.
 */
export const GUEST_OFFERS = {
  welcomeAppetizerName: "a free appetizer",
  welcomeAppetizerDetail: "Any appetizer on the menu, on your next visit.",
  rewardValidDays: 14,
  expiryReminderDaysBefore: 7,
  birthdayLeadDays: 7,
  birthdayOffer: "a birthday treat from the kitchen",
  referralFriendOffer: "the same welcome appetizer",
  referralReferrerOffer: "a thank-you on your next visit",
  pointsPerVisit: 25,
};

export const RESTAURANT = {
  name: "Urban Kitchen",
  tagline: "Pleasant Grove's newest elevated go-to.",
  street: "2085 W 525 S",
  city: "Pleasant Grove, UT",
  phoneDisplay: "801-406-2010",
  phoneE164: "+18014062010",
  googleReviewUrl: "https://www.google.com/search?q=Urban+Kitchen+Brunch+House+Pleasant+Grove+Google+review",
};

export function publicOffers(env = {}) {
  const placeId = String(env.GOOGLE_PLACE_ID || "").trim();
  return {
    ...GUEST_OFFERS,
    tagline: RESTAURANT.tagline,
    restaurant: RESTAURANT.name,
    googleReviewUrl: placeId
      ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`
      : RESTAURANT.googleReviewUrl,
  };
}

export function isLiveGuestDeploy(env = {}) {
  return String(env.CONTEXT || "").trim() === "production";
}
