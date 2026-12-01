"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import RatingDisplay from "../components/RatingDisplay";

const API = "http://127.0.0.1:5000";

const TOWN_COORDS = {
  colombo: { lat: 6.9271, lng: 79.8612 },
  kandy: { lat: 7.2906, lng: 80.6337 },
  peradeniya: { lat: 7.2699, lng: 80.5938 },
  galle: { lat: 6.0535, lng: 80.221 },
  ella: { lat: 6.8667, lng: 81.0466 },
  sigiriya: { lat: 7.957, lng: 80.7603 },
  dambulla: { lat: 7.8731, lng: 80.6511 },
  "nuwara eliya": { lat: 6.9497, lng: 80.7891 },
  jaffna: { lat: 9.6615, lng: 80.0255 },
  kurunegala: { lat: 7.4863, lng: 80.3647 },
  matara: { lat: 5.9549, lng: 80.555 },
  anuradhapura: { lat: 8.3114, lng: 80.4037 },
  negombo: { lat: 7.2008, lng: 79.8737 },
  kegalle: { lat: 7.2513, lng: 80.3464 },
  ratnapura: { lat: 6.6828, lng: 80.3992 },
  badulla: { lat: 6.9934, lng: 81.055 },
  trincomalee: { lat: 8.5874, lng: 81.2152 },
  batticaloa: { lat: 7.731, lng: 81.6747 },
  hambantota: { lat: 6.1241, lng: 81.1185 },
  kalutara: { lat: 6.5854, lng: 79.9607 },
  gampaha: { lat: 7.0873, lng: 79.9924 },
  matale: { lat: 7.4675, lng: 80.6234 },
  polonnaruwa: { lat: 7.9403, lng: 81.0188 },
  puttalam: { lat: 8.0362, lng: 79.8283 },
  monaragala: { lat: 6.8728, lng: 81.3507 },
  ampara: { lat: 7.2975, lng: 81.6747 },
  vavuniya: { lat: 8.7542, lng: 80.4982 },
  mannar: { lat: 8.981, lng: 79.9044 },
  kilinochchi: { lat: 9.3803, lng: 80.377 },
  mullaitivu: { lat: 9.2671, lng: 80.8142 }
};

function parseCoords(val) {
  if (!val) return null;
  const m = String(val).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (m) {
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat, lng };
    }
  }
  const key = String(val).trim().toLowerCase();
  if (TOWN_COORDS[key]) return TOWN_COORDS[key];
  for (const [name, coords] of Object.entries(TOWN_COORDS)) {
    if (key.includes(name)) return coords;
  }
  return null;
}

function haversineKm(a, b) {
  if (!a || !b) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h =
    s1 * s1 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * s2 * s2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

export default function DriversPage() {
  const [travelDate, setTravelDate] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [drivers, setDrivers] = useState([]);
  const [bookings, setBookings] = useState([]);

  const [loading, setLoading] = useState(false);
  const [bookingsLoading, setBookingsLoading] = useState(true);
  const [error, setError] = useState("");
  const [showUnavailable, setShowUnavailable] = useState(false);

  const [autoFallback, setAutoFallback] = useState(false);
  const [sendingId, setSendingId] = useState(null);
  const [message, setMessage] = useState("");
  const [requestSuccess, setRequestSuccess] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("bookingId");
    const date = params.get("travelDate");

    if (id && /^\d+$/.test(id)) {
      setBookingId(id);
    }

    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setTravelDate(date);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadBookings() {
      try {
        const response = await fetch(`${API}/api/bookings`, {
          credentials: "include",
          cache: "no-store"
        });

        if (!response.ok) {
          throw new Error(
            "Unable to verify bookings. Please login as a customer."
          );
        }

        const data = await response.json();

        if (!Array.isArray(data)) {
          throw new Error("Invalid booking data");
        }

        if (active) {
          setBookings(data);
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      } finally {
        if (active) {
          setBookingsLoading(false);
        }
      }
    }

    loadBookings();

    return () => {
      active = false;
    };
  }, []);

  const selectedBooking = bookings.find(
    (booking) =>
      Number(bookingId) > 0 && Number(booking.id) === Number(bookingId)
  );

  const bookingDate = selectedBooking
    ? String(selectedBooking.travelDate).slice(0, 10)
    : "";

  const matchingBookingId =
    selectedBooking &&
    selectedBooking.status === "Pending" &&
    bookingDate === travelDate
      ? selectedBooking.id
      : null;

  useEffect(() => {
    if (!travelDate || bookingsLoading) {
      setDrivers([]);
      return;
    }

    const controller = new AbortController();

    async function loadDrivers() {
      setLoading(true);
      setError("");
      setDrivers([]);

      try {
        let url = `${API}/api/drivers?travelDate=${encodeURIComponent(
          travelDate
        )}`;

        if (matchingBookingId) {
          url += `&bookingId=${encodeURIComponent(matchingBookingId)}`;
        }

        const response = await fetch(url, {
          credentials: "include",
          cache: "no-store",
          signal: controller.signal
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.message || "Failed to load drivers");
        }

        if (!Array.isArray(data)) {
          throw new Error("Invalid driver data");
        }

        if (!controller.signal.aborted) {
          setDrivers(data);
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

    loadDrivers();

    return () => controller.abort();
  }, [travelDate, matchingBookingId, bookingsLoading]);

  function validateBooking() {
    const id = Number(bookingId);

    if (!Number.isSafeInteger(id) || id < 1) {
      return "Please enter a valid Booking ID.";
    }

    if (!travelDate) {
      return "Please select your travel date.";
    }

    if (bookingsLoading) {
      return "Please wait while bookings are loading.";
    }

    if (!selectedBooking) {
      return "Booking not found in your account.";
    }

    if (selectedBooking.status !== "Pending") {
      return "Driver requests are only allowed for pending bookings.";
    }

    if (bookingDate !== travelDate) {
      return `Travel Date does not match your booking. Correct date: ${bookingDate}`;
    }

    return null;
  }

  async function requestDriver(driverId) {
    if (sendingId !== null || requestSuccess) {
      return;
    }

    setMessage("");

    const validationError = validateBooking();

    if (validationError) {
      setMessage(validationError);
      return;
    }

    const driver = drivers.find(
      (item) => Number(item.id) === Number(driverId)
    );

    if (!driver || !driver.availableForDate) {
      setMessage("This driver is unavailable.");
      return;
    }

    setSendingId(driverId);

    try {
      const response = await fetch(`${API}/api/driver-requests`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        credentials: "include",
        body: JSON.stringify({
          bookingId: Number(bookingId),
          driverId: Number(driverId),
          autoFallbackEnabled: autoFallback
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to request driver");
      }

      setRequestSuccess(true);
      setMessage(
        "Driver request sent successfully! Waiting for driver confirmation."
      );
    } catch (err) {
      setMessage(err.message);
    } finally {
      setSendingId(null);
    }
  }

  const pickupCoords = matchingBookingId
    ? parseCoords(selectedBooking?.pickupLocation) ||
      parseCoords(selectedBooking?.pickupDistrict)
    : null;

  const driversWithDistance = drivers.map((driver) => {
    const dist =
      driver.distanceFromPickupKm != null
        ? Number(driver.distanceFromPickupKm)
        : pickupCoords
        ? haversineKm(
            pickupCoords,
            parseCoords(driver.location) || parseCoords(driver.district)
          )
        : null;

    return {
      ...driver,
      computedDistanceKm: dist
    };
  });

  const sortedDrivers = [...driversWithDistance].sort((a, b) => {
    if (Boolean(a.availableForDate) !== Boolean(b.availableForDate)) {
      return a.availableForDate ? -1 : 1;
    }

    if (a.computedDistanceKm != null && b.computedDistanceKm != null) {
      if (a.computedDistanceKm !== b.computedDistanceKm) {
        return a.computedDistanceKm - b.computedDistanceKm;
      }
    } else if (a.computedDistanceKm != null) {
      return -1;
    } else if (b.computedDistanceKm != null) {
      return 1;
    }

    if (Boolean(a.sameDistrict) !== Boolean(b.sameDistrict)) {
      return a.sameDistrict ? -1 : 1;
    }

    return Number(a.id) - Number(b.id);
  });

  const availableDrivers = sortedDrivers.filter((driver) =>
    Boolean(driver.availableForDate)
  );

  const displayedDrivers = showUnavailable
    ? sortedDrivers
    : availableDrivers;

  const sameDistrictCount = availableDrivers.filter((driver) =>
    Boolean(driver.sameDistrict)
  ).length;

  return (
    <main
      style={{
        padding: "40px",
        fontFamily: "Arial",
        minHeight: "100vh"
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

      <h1>Our Drivers</h1>

      <p>
        Find available drivers for your tour. Drivers closest to your pickup
        location appear first.
      </p>

      <div
        style={{
          backgroundColor: "#f3f4f6",
          padding: "22px",
          borderRadius: "12px",
          marginBottom: "25px"
        }}
      >
        <h3>Request a Driver</h3>

        <p>Enter your active Tour Booking ID.</p>

        <label htmlFor="bookingId">
          <strong>Booking ID</strong>
        </label>

        <input
          id="bookingId"
          type="number"
          min="1"
          value={bookingId}
          disabled={requestSuccess || sendingId !== null}
          onChange={(e) => {
            setBookingId(e.target.value);
            setMessage("");
            setRequestSuccess(false);
          }}
          placeholder="Example: 4019"
          style={inputStyle}
        />

        {selectedBooking && (
          <div
            style={{
              backgroundColor: "#e0f2fe",
              padding: "14px",
              borderRadius: "8px",
              marginTop: "15px"
            }}
          >
            <p>
              <strong>Tour:</strong> {selectedBooking.tourName}
            </p>

            <p>
              <strong>Travel Date:</strong> {bookingDate}
            </p>

            {selectedBooking.pickupLocation && (
              <p>
                <strong>Pickup Point:</strong> {selectedBooking.pickupLocation}
              </p>
            )}

            <p>
              <strong>Status:</strong> {selectedBooking.status}
            </p>

            {matchingBookingId && (
              <p style={{ color: "#166534" }}>
                <strong>
                  Sorted nearest-first from your pickup location.
                </strong>
              </p>
            )}
          </div>
        )}

        <label
          style={{
            display: "flex",
            gap: "12px",
            alignItems: "flex-start",
            marginTop: "20px",
            cursor: "pointer"
          }}
        >
          <input
            type="checkbox"
            checked={autoFallback}
            disabled={requestSuccess || sendingId !== null}
            onChange={(e) => setAutoFallback(e.target.checked)}
          />

          <span>
            <strong>Automatically find another driver</strong>

            <small
              style={{
                display: "block",
                marginTop: "5px",
                lineHeight: "1.6"
              }}
            >
              If my selected driver rejects or does not respond within 10
              minutes, I agree to send a request to another available driver.
              The new driver must accept first.
            </small>
          </span>
        </label>

        <p style={{ fontSize: "13px", marginTop: "15px" }}>
          Find your Booking ID in the{" "}
          <Link href="/bookings">Booking Dashboard</Link>.
        </p>

        {message && (
          <div
            role="status"
            style={{
              padding: "12px",
              marginTop: "15px",
              borderRadius: "8px",
              backgroundColor: requestSuccess ? "#dcfce7" : "#fee2e2",
              color: requestSuccess ? "#166534" : "#991b1b"
            }}
          >
            <strong>{message}</strong>

            {requestSuccess && (
              <p>
                <Link href="/bookings">View Booking Status →</Link>
              </p>
            )}
          </div>
        )}
      </div>

      <div style={{ marginBottom: "25px" }}>
        <label htmlFor="travelDate">
          <strong>Travel Date: </strong>
        </label>

        <input
          id="travelDate"
          type="date"
          value={travelDate}
          disabled={requestSuccess || sendingId !== null}
          onChange={(e) => {
            setTravelDate(e.target.value);
            setMessage("");
          }}
          style={inputStyle}
        />
      </div>

      {!travelDate && <p>Please select a travel date.</p>}

      {loading && <p>Loading drivers...</p>}

      {bookingsLoading && <p>Checking your bookings...</p>}

      {error && <p style={{ color: "#b91c1c" }}>{error}</p>}

      {travelDate && !loading && !error && (
        <>
          <h3>Available Drivers: {availableDrivers.length}</h3>

          {matchingBookingId && (
            <div
              style={{
                backgroundColor: "#f0fdf4",
                border: "1px solid #86efac",
                padding: "15px",
                borderRadius: "8px",
                marginBottom: "20px"
              }}
            >
              <strong>Nearest-First Pickup Matching</strong>

              <p style={{ marginBottom: "5px" }}>
                Drivers are ordered from closest to farthest based on your
                pickup location ({sameDistrictCount} in your pickup district).
              </p>

              <p style={{ marginBottom: 0 }}>
                Closer drivers mean lower driver pickup charges (Rs. 70/km).
              </p>
            </div>
          )}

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
            Show unavailable drivers too
          </label>

          {displayedDrivers.length === 0 ? (
            <p>No drivers found for the selected date.</p>
          ) : (
            <div className="tour-grid">
              {displayedDrivers.map((driver) => (
                <div key={driver.id} className="tour-card">
                  <h3>{driver.name}</h3>

                  {matchingBookingId &&
                    driver.computedDistanceKm != null &&
                    driver.availableForDate && (
                      <p
                        style={{
                          display: "inline-block",
                          backgroundColor: "#dcfce7",
                          color: "#166534",
                          padding: "6px 10px",
                          borderRadius: "6px",
                          fontSize: "13px",
                          fontWeight: "bold",
                          marginRight: "8px"
                        }}
                      >
                        ~{driver.computedDistanceKm} km from pickup
                      </p>
                    )}

                  {matchingBookingId &&
                    driver.sameDistrict &&
                    driver.availableForDate && (
                      <p
                        style={{
                          display: "inline-block",
                          backgroundColor: "#e0f2fe",
                          color: "#1e40af",
                          padding: "6px 10px",
                          borderRadius: "6px",
                          fontSize: "13px",
                          fontWeight: "bold"
                        }}
                      >
                        ✓ Same District
                      </p>
                    )}

                  <p>
                    <strong>Vehicle:</strong> {driver.vehicle}
                  </p>

                  <p>
                    <strong>Location:</strong> {driver.location}
                  </p>

                  <p>
                    <strong>District:</strong>{" "}
                    {driver.district || "Not specified"}
                  </p>

                  <p>
                    <strong>Status:</strong>{" "}
                    <strong
                      style={{
                        color: driver.availableForDate ? "green" : "red"
                      }}
                    >
                      {driver.availableForDate ? "Available" : "Unavailable"}
                    </strong>
                  </p>

                  <RatingDisplay type="driver" personId={driver.id} />

                  <button
                    type="button"
                    className="details-btn"
                    disabled={
                      !driver.availableForDate ||
                      sendingId !== null ||
                      requestSuccess ||
                      bookingsLoading
                    }
                    onClick={() => requestDriver(driver.id)}
                    style={{
                      marginTop: "12px",
                      opacity:
                        !driver.availableForDate ||
                        requestSuccess ||
                        bookingsLoading
                          ? 0.5
                          : 1
                    }}
                  >
                    {sendingId === driver.id
                      ? "Sending Request..."
                      : !driver.availableForDate
                      ? "Unavailable"
                      : requestSuccess
                      ? "Request Sent"
                      : "Request Driver"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}

const inputStyle = {
  padding: "10px",
  marginTop: "10px",
  marginBottom: "12px",
  border: "1px solid #ccc",
  borderRadius: "6px",
  maxWidth: "100%"
};