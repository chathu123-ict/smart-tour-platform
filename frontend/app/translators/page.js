"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import RatingDisplay from "../components/RatingDisplay";

const API = "http://127.0.0.1:5000";

const languages = [
  "English",
  "Sinhala",
  "Tamil",
  "Japanese",
  "Chinese",
  "French",
  "German",
  "Hindi",
  "Korean",
  "Arabic",
  "Spanish",
  "Russian"
];

const DISTRICT_COORDS = {
  Colombo: { lat: 6.9271, lng: 79.8612 },
  Gampaha: { lat: 7.0873, lng: 79.999 },
  Kalutara: { lat: 6.5854, lng: 79.9607 },
  Kandy: { lat: 7.2906, lng: 80.6337 },
  Matale: { lat: 7.4675, lng: 80.6234 },
  "Nuwara Eliya": { lat: 6.9497, lng: 80.7891 },
  Galle: { lat: 6.0535, lng: 80.221 },
  Matara: { lat: 5.9549, lng: 80.555 },
  Hambantota: { lat: 6.1429, lng: 81.1212 },
  Jaffna: { lat: 9.6615, lng: 80.0255 },
  Kilinochchi: { lat: 9.3803, lng: 80.377 },
  Mannar: { lat: 8.981, lng: 79.9044 },
  Vavuniya: { lat: 8.7542, lng: 80.4982 },
  Mullaitivu: { lat: 9.2671, lng: 80.8142 },
  Batticaloa: { lat: 7.731, lng: 81.6747 },
  Ampara: { lat: 7.2975, lng: 81.682 },
  Trincomalee: { lat: 8.5874, lng: 81.2152 },
  Kurunegala: { lat: 7.4863, lng: 80.3647 },
  Puttalam: { lat: 8.0362, lng: 79.8283 },
  Anuradhapura: { lat: 8.3114, lng: 80.4037 },
  Polonnaruwa: { lat: 7.9403, lng: 81.0188 },
  Badulla: { lat: 6.9934, lng: 81.055 },
  Monaragala: { lat: 6.8728, lng: 81.3507 },
  Ratnapura: { lat: 6.6828, lng: 80.3992 },
  Kegalle: { lat: 7.2513, lng: 80.3464 }
};

const TOWN_TO_DISTRICT = {
  sigiriya: "Matale",
  dambulla: "Matale",
  ella: "Badulla",
  haputale: "Badulla",
  bandarawela: "Badulla",
  peradeniya: "Kandy",
  negombo: "Gampaha",
  unawatuna: "Galle",
  hikkaduwa: "Galle",
  mirissa: "Matara",
  weligama: "Matara",
  tangalle: "Hambantota",
  yala: "Hambantota"
};

function unpackLanguagesAndDistrict(rawLanguages) {
  const parts = String(rawLanguages || "").split(" ||| ");
  return {
    languages: (parts[0] || "").trim(),
    district: (parts[1] || "").trim()
  };
}

function cleanPackedDestination(rawText) {
  return String(rawText || "").split(" ||| ")[0].trim();
}

function parseLatLng(text) {
  if (!text) return null;
  const m = String(text).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function resolveDistrictName(value) {
  if (!value) return "";
  const lower = String(value).toLowerCase();
  for (const dist of Object.keys(DISTRICT_COORDS)) {
    if (lower.includes(dist.toLowerCase())) {
      return dist;
    }
  }
  for (const [town, dist] of Object.entries(TOWN_TO_DISTRICT)) {
    if (lower.includes(town)) {
      return dist;
    }
  }
  return "";
}

function resolveCoords(value) {
  if (!value) return null;
  const parsed = parseLatLng(value);
  if (parsed) return parsed;

  const matchedDistrict = resolveDistrictName(value);
  if (matchedDistrict && DISTRICT_COORDS[matchedDistrict]) {
    return DISTRICT_COORDS[matchedDistrict];
  }
  return null;
}

function haversineKm(a, b) {
  if (!a || !b) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s1 =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a.lat)) *
      Math.cos(toRad(b.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(s1), Math.sqrt(1 - s1)) * 10) / 10;
}

export default function TranslatorsPage() {
  const [travelDate, setTravelDate] = useState("");
  const [language, setLanguage] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [destinationText, setDestinationText] = useState("");
  const [sortByNearest, setSortByNearest] = useState(true);

  const [translators, setTranslators] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showUnavailable, setShowUnavailable] = useState(false);

  const [sendingId, setSendingId] = useState(null);
  const [requestMessage, setRequestMessage] = useState("");
  const [requestSuccess, setRequestSuccess] = useState(false);
  const [autoFallbackEnabled, setAutoFallbackEnabled] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("bookingId");
    const date = params.get("travelDate");
    const dest = params.get("destination");

    if (id && /^\d+$/.test(id) && Number(id) > 0) {
      setBookingId(id);
    }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setTravelDate(date);
    }
    if (dest) {
      setDestinationText(cleanPackedDestination(dest));
    }
  }, []);

  useEffect(() => {
    if (!bookingId) return;
    let active = true;

    async function loadBookingDestination() {
      try {
        const res = await fetch(`${API}/api/bookings`, {
          credentials: "include",
          cache: "no-store"
        });
        if (!res.ok) return;
        const list = await res.json();
        if (!Array.isArray(list) || !active) return;

        const found = list.find((b) => Number(b.id) === Number(bookingId));
        if (found) {
          const rawDest =
            found.destination ||
            found.dropoffLocation ||
            found.tourLocation ||
            found.pickupDistrict ||
            "";
          const cleanDest = cleanPackedDestination(rawDest);
          if (cleanDest && !destinationText) {
            setDestinationText(cleanDest);
          }
          if (found.travelDate && !travelDate) {
            setTravelDate(String(found.travelDate).slice(0, 10));
          }
        }
      } catch {
        // ignore
      }
    }

    loadBookingDestination();
    return () => {
      active = false;
    };
  }, [bookingId]);

  useEffect(() => {
    if (!travelDate) {
      setTranslators([]);
      setError("");
      setLoading(false);
      return;
    }

    const controller = new AbortController();

    async function loadTranslators() {
      setLoading(true);
      setError("");
      setTranslators([]);

      try {
        const params = new URLSearchParams();
        params.set("travelDate", travelDate);
        params.set("includeUnavailable", "true");

        if (language) {
          params.set("language", language);
        }

        const response = await fetch(
          `${API}/api/translators?${params.toString()}`,
          {
            cache: "no-store",
            credentials: "include",
            signal: controller.signal
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.message || "Failed to load translators");
        }

        if (!Array.isArray(data)) {
          throw new Error("Invalid translator data");
        }

        if (!controller.signal.aborted) {
          setTranslators(data);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadTranslators();
    return () => controller.abort();
  }, [travelDate, language]);

  function isAvailable(translator) {
    return (
      translator.availableForDate === true ||
      translator.availableForDate === 1
    );
  }

  const destCoords = useMemo(
    () => resolveCoords(destinationText),
    [destinationText]
  );

  const destDistrict = useMemo(
    () => resolveDistrictName(destinationText),
    [destinationText]
  );

  const enrichedAndSortedTranslators = useMemo(() => {
    const withDist = translators.map((t) => {
      const unpacked = unpackLanguagesAndDistrict(t.languages);
      const baseArea = t.location || t.district || unpacked.district || "";
      const tCoords = resolveCoords(baseArea);
      const distKm =
        destCoords && tCoords ? haversineKm(destCoords, tCoords) : null;
      const sameDistrict =
        Boolean(destDistrict) &&
        baseArea.toLowerCase() === destDistrict.toLowerCase();

      return {
        ...t,
        cleanLanguages: unpacked.languages,
        baseArea,
        approxDistanceKm: distKm,
        sameDistrict
      };
    });

    if (!sortByNearest || !destCoords) {
      return withDist;
    }

    return [...withDist].sort((a, b) => {
      if (a.sameDistrict && !b.sameDistrict) return -1;
      if (!a.sameDistrict && b.sameDistrict) return 1;
      if (a.approxDistanceKm === null && b.approxDistanceKm === null) return 0;
      if (a.approxDistanceKm === null) return 1;
      if (b.approxDistanceKm === null) return -1;
      return a.approxDistanceKm - b.approxDistanceKm;
    });
  }, [translators, destCoords, destDistrict, sortByNearest]);

  const availableTranslators = enrichedAndSortedTranslators.filter(
    isAvailable
  );

  const displayedTranslators = showUnavailable
    ? enrichedAndSortedTranslators
    : availableTranslators;

  async function requestTranslator(translatorId) {
    const id = Number(bookingId);

    setRequestMessage("");
    setRequestSuccess(false);

    if (!Number.isSafeInteger(id) || id < 1) {
      setRequestMessage("Please enter a valid Booking ID");
      return;
    }

    if (!travelDate) {
      setRequestMessage("Please select your booking travel date");
      return;
    }

    setSendingId(translatorId);

    try {
      const response = await fetch(`${API}/api/translator-requests`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        credentials: "include",
        body: JSON.stringify({
          bookingId: id,
          translatorId,
          autoFallbackEnabled
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Translator request failed");
      }

      setRequestSuccess(true);
      setRequestMessage(
        `Translator request #${data.request.id} sent successfully! Status: Pending`
      );
    } catch (err) {
      setRequestMessage(err.message);
    } finally {
      setSendingId(null);
    }
  }

  const inputStyle = {
    padding: "10px",
    border: "1px solid #ccc",
    borderRadius: "5px",
    width: "100%",
    marginTop: "8px",
    boxSizing: "border-box"
  };

  return (
    <main
      style={{
        padding: "40px",
        fontFamily: "Arial"
      }}
    >
      <div
        style={{
          display: "flex",
          gap: "12px",
          flexWrap: "wrap",
          marginBottom: "30px"
        }}
      >
        <Link href="/" className="back-btn">
          ← Back to Home
        </Link>

        <Link
          href="/bookings"
          className="back-btn"
          style={{ backgroundColor: "#2563eb" }}
        >
          ← Back to Booking Dashboard
        </Link>
      </div>

      <h1>Our Translators</h1>

      <p>
        Translators are ordered closest to your <strong>Trip Destination</strong>{" "}
        so they can meet you locally without extra travel fees.
      </p>

      <div
        style={{
          backgroundColor: "#f3f4f6",
          padding: "20px",
          borderRadius: "10px",
          marginBottom: "25px"
        }}
      >
        <h3>Request a Translator</h3>

        <p>Enter your active Tour Booking ID to request a translator.</p>

        <label htmlFor="bookingId">
          <strong>Booking ID:</strong>
        </label>

        <input
          id="bookingId"
          type="number"
          min="1"
          placeholder="Example: 4008"
          value={bookingId}
          onChange={(e) => {
            setBookingId(e.target.value);
            setRequestMessage("");
          }}
          style={{
            ...inputStyle,
            maxWidth: "300px"
          }}
        />

        <label
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "10px",
            marginTop: "15px",
            marginBottom: "15px"
          }}
        >
          <input
            type="checkbox"
            checked={autoFallbackEnabled}
            onChange={(e) => setAutoFallbackEnabled(e.target.checked)}
          />

          <span>
            <strong>Automatically find another translator</strong>
            <small style={{ display: "block", marginTop: "5px" }}>
              If my selected translator rejects or does not respond within 10
              minutes, I agree to send a request to another available
              translator. The new translator must accept first.
            </small>
          </span>
        </label>

        <p style={{ fontSize: "13px" }}>
          You can find your Booking ID in the{" "}
          <Link href="/bookings">Booking Dashboard</Link>.
        </p>

        {requestMessage && (
          <p
            role="status"
            style={{
              color: requestSuccess ? "green" : "red",
              fontWeight: "bold"
            }}
          >
            {requestMessage}
          </p>
        )}
      </div>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "20px",
          marginBottom: "25px"
        }}
      >
        <div>
          <label htmlFor="travelDate">
            <strong>Travel Date:</strong>
          </label>
          <input
            id="travelDate"
            type="date"
            value={travelDate}
            onChange={(e) => setTravelDate(e.target.value)}
            style={{
              ...inputStyle,
              minWidth: "200px"
            }}
          />
        </div>

        <div>
          <label htmlFor="language">
            <strong>Language:</strong>
          </label>
          <select
            id="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            style={{
              ...inputStyle,
              minWidth: "200px"
            }}
          >
            <option value="">All Languages</option>
            {languages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="destinationFilter">
            <strong>Trip Destination (Nearest First):</strong>
          </label>
          <input
            id="destinationFilter"
            type="text"
            placeholder="e.g. Kandy, Sigiriya, Ella"
            value={destinationText}
            onChange={(e) => setDestinationText(e.target.value)}
            style={{
              ...inputStyle,
              minWidth: "220px"
            }}
          />
        </div>
      </div>

      {destCoords && (
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            marginBottom: "15px",
            marginRight: "20px"
          }}
        >
          <input
            type="checkbox"
            checked={sortByNearest}
            onChange={(e) => setSortByNearest(e.target.checked)}
          />
          Sort closest to destination ({destinationText})
        </label>
      )}

      {!travelDate && (
        <p>Please select a travel date to view available translators.</p>
      )}

      {loading && <p>Loading translators...</p>}

      {error && <p style={{ color: "red" }}>{error}</p>}

      {travelDate && !loading && !error && (
        <>
          <h3>Available Translators: {availableTranslators.length}</h3>

          <label
            style={{
              display: "block",
              marginBottom: "20px"
            }}
          >
            <input
              type="checkbox"
              checked={showUnavailable}
              onChange={(e) => setShowUnavailable(e.target.checked)}
            />{" "}
            Show unavailable translators too
          </label>

          {displayedTranslators.length === 0 ? (
            <p>
              No translators found for the selected date and language.
            </p>
          ) : (
            <div className="tour-grid">
              {displayedTranslators.map((translator) => {
                const available = isAvailable(translator);

                return (
                  <div key={translator.id} className="tour-card">
                    <h3>{translator.name}</h3>

                    <p>
                      <strong>Languages:</strong> {translator.cleanLanguages}
                    </p>

                    {translator.baseArea && (
                      <p>
                        <strong>Base District:</strong> {translator.baseArea}
                      </p>
                    )}

                    {translator.sameDistrict && (
                      <p style={{ color: "#15803d", fontWeight: "bold" }}>
                        Same District as Destination ({destDistrict})
                      </p>
                    )}

                    {!translator.sameDistrict &&
                      translator.approxDistanceKm !== null && (
                        <p style={{ color: "#166534", fontWeight: "bold" }}>
                          Approx. {translator.approxDistanceKm} km from destination
                        </p>
                      )}

                    <p>
                      <strong>Daily Fee:</strong> Rs.{" "}
                      {Number(translator.feePerDay).toLocaleString("en-LK")}
                    </p>

                    <p>
                      <strong>Status:</strong>{" "}
                      <strong
                        style={{
                          color: available ? "green" : "red"
                        }}
                      >
                        {available ? "Available" : "Unavailable"}
                      </strong>
                    </p>

                    <RatingDisplay type="translator" personId={translator.id} />

                    <button
                      type="button"
                      disabled={!available || sendingId !== null}
                      onClick={() => requestTranslator(translator.id)}
                      style={{
                        padding: "12px",
                        width: "100%",
                        marginTop: "10px",
                        backgroundColor: available ? "#166534" : "#9ca3af",
                        color: "white",
                        border: "none",
                        borderRadius: "6px",
                        cursor:
                          available && sendingId === null
                            ? "pointer"
                            : "not-allowed"
                      }}
                    >
                      {sendingId === translator.id
                        ? "Sending Request..."
                        : available
                        ? "Request Translator"
                        : "Unavailable"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </main>
  );
}