try {
  require("dotenv").config();
} catch {
  // Ignore if dotenv is already loaded or unavailable
}

const ORS_BASE_URL = "https://api.openrouteservice.org";
const MAX_CUSTOMER_TRIP_HOURS = 12;

// Sri Lanka Districts & Major Tourist Locations fallback coordinates [longitude, latitude]
const SRI_LANKA_PLACES = {
  ampara: [81.6747, 7.2975],
  anuradhapura: [80.4037, 8.3114],
  badulla: [81.055, 6.9934],
  batticaloa: [81.6924, 7.731],
  colombo: [79.8612, 6.9271],
  galle: [80.221, 6.0535],
  gampaha: [80.0098, 7.084],
  hambantota: [81.1185, 6.1246],
  jaffna: [80.0255, 9.6615],
  kalutara: [79.9593, 6.5854],
  kandy: [80.6337, 7.2906],
  kegalle: [80.3464, 7.2513],
  kilinochchi: [80.3982, 9.3803],
  kurunegala: [80.3623, 7.4863],
  mannar: [79.9044, 8.981],
  matale: [80.6234, 7.4675],
  matara: [80.555, 5.9549],
  monaragala: [81.3507, 6.8728],
  mullaitivu: [80.8142, 9.2671],
  "nuwara eliya": [80.7891, 6.9497],
  polonnaruwa: [81.0027, 7.9403],
  puttalam: [79.8283, 8.0362],
  ratnapura: [80.3992, 6.6828],
  trincomalee: [81.2152, 8.5874],
  vavuniya: [80.4982, 8.7542],
  sigiriya: [80.7603, 7.957],
  dambulla: [80.6517, 7.8731],
  ella: [81.0466, 6.8667],
  mirissa: [80.4716, 5.9483],
  unawatuna: [80.2489, 6.0174],
  bentota: [79.9958, 6.4213],
  negombo: [79.8358, 7.2008],
  katunayake: [79.8841, 7.1808],
  airport: [79.8841, 7.1808],
  yala: [81.5169, 6.3698],
  pinnawala: [80.3872, 7.3008],
  haputale: [80.951, 6.7657],
  "horton plains": [80.8023, 6.8028],
  arugam: [81.8364, 6.8404],
  hikkaduwa: [80.1063, 6.1395],
  kalpitiya: [79.7596, 8.2295]
};

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function parseCoordinateString(text) {
  const match = String(text || "")
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);

  if (!match) return null;

  const lat = Number(match[1]);
  const lon = Number(match[2]);

  if (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= 5 &&
    lat <= 10.5 &&
    lon >= 79 &&
    lon <= 82.5
  ) {
    return [lon, lat]; // [longitude, latitude]
  }

  return null;
}

function lookupFallbackCoords(placeName) {
  const normalized = String(placeName || "")
    .trim()
    .toLowerCase();

  if (!normalized) return null;

  if (SRI_LANKA_PLACES[normalized]) {
    return SRI_LANKA_PLACES[normalized];
  }

  for (const [key, coords] of Object.entries(SRI_LANKA_PLACES)) {
    if (normalized.includes(key)) {
      return coords;
    }
  }

  return null;
}

async function resolveLocationCoords(locationText) {
  const raw = String(locationText || "").trim();
  if (!raw) {
    throw new Error("Location name is required for routing.");
  }

  const directCoords = parseCoordinateString(raw);
  if (directCoords) {
    return directCoords;
  }

  const apiKey = process.env.ORS_API_KEY;
  if (apiKey) {
    try {
      const url = new URL(`${ORS_BASE_URL}/geocode/search`);
      url.searchParams.set("api_key", apiKey);
      url.searchParams.set("text", `${raw}, Sri Lanka`);
      url.searchParams.set("boundary.country", "LKA");
      url.searchParams.set("size", "1");

      const response = await fetch(url.toString());
      if (response.ok) {
        const data = await response.json();
        const coords = data?.features?.[0]?.geometry?.coordinates;
        if (Array.isArray(coords) && coords.length >= 2) {
          return [Number(coords[0]), Number(coords[1])];
        }
      }
    } catch (err) {
      console.warn("ORS Geocode fallback triggered for:", raw, err.message);
    }
  }

  const fallback = lookupFallbackCoords(raw);
  if (fallback) {
    return fallback;
  }

  throw new Error(`Could not find Sri Lankan map coordinates for "${raw}".`);
}

function estimateRoadFallback(fromCoords, toCoords) {
  const [lon1, lat1] = fromCoords;
  const [lon2, lat2] = toCoords;
  const toRad = (deg) => (deg * Math.PI) / 180;

  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;

  const straightKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const estimatedRoadKm = straightKm * 1.35;
  const estimatedHours = estimatedRoadKm / 45;

  return {
    distanceKm: round2(estimatedRoadKm),
    durationHours: round2(estimatedHours),
    source: "fallback-estimate"
  };
}

async function getRoadLeg(fromCoords, toCoords) {
  if (
    Math.abs(fromCoords[0] - toCoords[0]) < 0.001 &&
    Math.abs(fromCoords[1] - toCoords[1]) < 0.001
  ) {
    return { distanceKm: 0, durationHours: 0, source: "same-location" };
  }

  const apiKey = process.env.ORS_API_KEY;
  if (apiKey) {
    try {
      const response = await fetch(
        `${ORS_BASE_URL}/v2/directions/driving-car`,
        {
          method: "POST",
          headers: {
            Authorization: apiKey,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            coordinates: [fromCoords, toCoords]
          })
        }
      );

      if (response.ok) {
        const data = await response.json();
        const summary = data?.routes?.[0]?.summary;
        if (summary && typeof summary.distance === "number") {
          return {
            distanceKm: round2(summary.distance / 1000),
            durationHours: round2(summary.duration / 3600),
            source: "openrouteservice"
          };
        }
      }
    } catch (err) {
      console.warn("ORS Directions fallback triggered:", err.message);
    }
  }

  return estimateRoadFallback(fromCoords, toCoords);
}

/**
 * Calculate all 5 distance legs and customer in-vehicle duration (max 12 hours).
 * Excludes driverPickup and driverReturn from the 12-hour limit.
 */
async function calculateRouteMetrics({
  driverLocation = null,
  pickupLocation,
  tourLocation,
  dropoffLocation,
  tripType = "round-trip"
}) {
  const normalizedTripType =
    String(tripType || "round-trip").trim().toLowerCase() === "one-way"
      ? "one-way"
      : "round-trip";

  const pickupCoords = await resolveLocationCoords(pickupLocation);
  const tourCoords = await resolveLocationCoords(tourLocation);

  const finalDropoffText =
    String(dropoffLocation || "").trim() ||
    (normalizedTripType === "round-trip" ? pickupLocation : tourLocation);

  const dropoffCoords = await resolveLocationCoords(finalDropoffText);

  const hasDriverLocation = Boolean(String(driverLocation || "").trim());
  const driverCoords = hasDriverLocation
    ? await resolveLocationCoords(driverLocation)
    : null;

  // Leg 1: Driver Base -> Customer Pickup (NOT counted in 12-hour customer limit)
  const leg1 = driverCoords
    ? await getRoadLeg(driverCoords, pickupCoords)
    : { distanceKm: 0, durationHours: 0, source: "no-driver-yet" };

  // Leg 2: Customer Pickup -> Tour Destination (COUNTED in 12-hour limit)
  const leg2 = await getRoadLeg(pickupCoords, tourCoords);

  let returnKm = 0;
  let extraPickupKm = 0;
  let driverReturnKm = 0;

  // Only time customer spends inside the vehicle counts toward the 12-hour max
  let customerDurationHours = leg2.durationHours;
  let driverCommuteHours = leg1.durationHours;

  if (normalizedTripType === "round-trip") {
    // Leg 3: Tour Destination -> Customer Drop-off (COUNTED in 12-hour limit)
    const leg3 = await getRoadLeg(tourCoords, dropoffCoords);
    returnKm = leg3.distanceKm;
    customerDurationHours += leg3.durationHours;

    // Leg 5: Customer Drop-off -> Driver Base (NOT counted in 12-hour limit)
    if (driverCoords) {
      const leg5 = await getRoadLeg(dropoffCoords, driverCoords);
      driverReturnKm = leg5.distanceKm;
      driverCommuteHours += leg5.durationHours;
    }
  } else {
    // One-way trip: if customer drop-off is beyond tour destination, count that leg too
    if (
      String(dropoffLocation || "").trim() &&
      String(dropoffLocation).trim().toLowerCase() !==
        String(tourLocation).trim().toLowerCase()
    ) {
      const extraLeg = await getRoadLeg(tourCoords, dropoffCoords);
      leg2.distanceKm = round2(leg2.distanceKm + extraLeg.distanceKm);
      customerDurationHours += extraLeg.durationHours;
    }

    // Leg 5: Driver returns empty to base (NOT counted in 12-hour limit)
    if (driverCoords) {
      const leg5 = await getRoadLeg(dropoffCoords, driverCoords);
      driverReturnKm = leg5.distanceKm;
      driverCommuteHours += leg5.durationHours;
    }
  }

  const roundedCustomerHours = round2(customerDurationHours);
  const roundedDriverHours = round2(driverCommuteHours);

  return {
    tripType: normalizedTripType,
    driverPickupKm: round2(leg1.distanceKm),
    outboundKm: round2(leg2.distanceKm),
    returnKm: round2(returnKm),
    extraPickupKm: round2(extraPickupKm),
    driverReturnKm: round2(driverReturnKm),
    customerDurationHours: roundedCustomerHours,
    driverCommuteHours: roundedDriverHours,
    totalDurationHours: round2(roundedCustomerHours + roundedDriverHours),
    maxAllowedCustomerHours: MAX_CUSTOMER_TRIP_HOURS,
    exceedsMaxHours: roundedCustomerHours > MAX_CUSTOMER_TRIP_HOURS,
    routingSource: leg2.source
  };
}

module.exports = {
  MAX_CUSTOMER_TRIP_HOURS,
  resolveLocationCoords,
  getRoadLeg,
  calculateRouteMetrics
};