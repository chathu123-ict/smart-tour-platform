"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { districts } from "../data/districts";

const API = "http://127.0.0.1:5000";

function parseLatLng(text) {
  if (!text) return null;
  const m = String(text).match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

export default function BookingForm({
  tourId,
  tourLocation = "",
  tourName = ""
}) {
  const router = useRouter();

  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const [tripType, setTripType] = useState("round-trip");
  const [pickupDistrict, setPickupDistrict] = useState("");
  const [pickupLocation, setPickupLocation] = useState("");
  const [dropoffLocation, setDropoffLocation] = useState("");
  const [mapTarget, setMapTarget] = useState("pickup"); // "pickup" | "dropoff"

  const [quote, setQuote] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState("");

  const mapBoxRef = useRef(null);
  const mapObjRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const dropoffMarkerRef = useRef(null);
  const mapTargetRef = useRef(mapTarget);
  const tripTypeRef = useRef(tripType);

  useEffect(() => {
    mapTargetRef.current = mapTarget;
  }, [mapTarget]);

  useEffect(() => {
    tripTypeRef.current = tripType;
  }, [tripType]);

  // Load logged-in customer
  useEffect(() => {
    let active = true;

    async function loadUser() {
      try {
        const response = await fetch(`${API}/api/me`, {
          credentials: "include",
          cache: "no-store"
        });

        if (response.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(`/tours/${tourId}`)}`);
          return;
        }

        if (!response.ok) throw new Error("Unable to verify login");
        const data = await response.json();

        if (!data.user) {
          router.replace(`/login?next=${encodeURIComponent(`/tours/${tourId}`)}`);
          return;
        }

        if (String(data.user.role).toLowerCase() !== "customer") {
          router.replace("/login");
          return;
        }

        if (active) setUser(data.user);
      } catch (err) {
        if (active) setMessage("Error: " + err.message);
      } finally {
        if (active) setChecking(false);
      }
    }

    loadUser();
    return () => {
      active = false;
    };
  }, [router, tourId]);

  // Initialize interactive Leaflet map for picking Pickup / Drop-off
  useEffect(() => {
    if (checking || !user || !mapBoxRef.current) return;

    let cancelled = false;

    async function initMap() {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapBoxRef.current) return;

      if (!document.getElementById("leaflet-css-link")) {
        const link = document.createElement("link");
        link.id = "leaflet-css-link";
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        document.head.appendChild(link);
      }

      if (mapObjRef.current) {
        mapObjRef.current.remove();
        mapObjRef.current = null;
      }

      const map = L.map(mapBoxRef.current, {
        center: [7.2906, 80.6337],
        zoom: 8
      });
      mapObjRef.current = map;

      L.tileLayer("/api/map-tile?v=5&style=streets&z={z}&x={x}&y={y}", {
        attribution: "Map data © OpenStreetMap",
        maxZoom: 19
      }).addTo(map);

      map.on("click", (e) => {
        const lat = Number(e.latlng.lat.toFixed(4));
        const lng = Number(e.latlng.lng.toFixed(4));
        const coordStr = `${lat}, ${lng}`;

        setQuote(null);
        setQuoteError("");

        if (mapTargetRef.current === "pickup") {
          setPickupLocation(coordStr);
          if (pickupMarkerRef.current) {
            pickupMarkerRef.current.setLatLng([lat, lng]);
          } else {
            pickupMarkerRef.current = L.circleMarker([lat, lng], {
              radius: 8,
              color: "#15803d",
              fillColor: "#22c55e",
              fillOpacity: 0.9
            })
              .addTo(map)
              .bindPopup("Pickup Point");
          }

          if (tripTypeRef.current === "round-trip") {
            setDropoffLocation(coordStr);
            if (dropoffMarkerRef.current) {
              dropoffMarkerRef.current.setLatLng([lat, lng]);
            }
          }
        } else {
          setDropoffLocation(coordStr);
          if (dropoffMarkerRef.current) {
            dropoffMarkerRef.current.setLatLng([lat, lng]);
          } else {
            dropoffMarkerRef.current = L.circleMarker([lat, lng], {
              radius: 8,
              color: "#1d4ed8",
              fillColor: "#3b82f6",
              fillOpacity: 0.9
            })
              .addTo(map)
              .bindPopup("Drop-off Point");
          }
        }
      });

      setTimeout(() => map.invalidateSize(), 120);
    }

    initMap();

    return () => {
      cancelled = true;
      pickupMarkerRef.current = null;
      dropoffMarkerRef.current = null;
      if (mapObjRef.current) {
        mapObjRef.current.remove();
        mapObjRef.current = null;
      }
    };
  }, [checking, user]);

  // Sync markers when coordinates change
  useEffect(() => {
    let active = true;
    async function syncMarkers() {
      const L = (await import("leaflet")).default;
      if (!active || !mapObjRef.current) return;

      const p = parseLatLng(pickupLocation);
      if (p) {
        if (pickupMarkerRef.current) {
          pickupMarkerRef.current.setLatLng([p.lat, p.lng]);
        } else {
          pickupMarkerRef.current = L.circleMarker([p.lat, p.lng], {
            radius: 8,
            color: "#15803d",
            fillColor: "#22c55e",
            fillOpacity: 0.9
          })
            .addTo(mapObjRef.current)
            .bindPopup("Pickup Point");
        }
      }

      const d = parseLatLng(dropoffLocation);
      if (d) {
        if (dropoffMarkerRef.current) {
          dropoffMarkerRef.current.setLatLng([d.lat, d.lng]);
        } else {
          dropoffMarkerRef.current = L.circleMarker([d.lat, d.lng], {
            radius: 8,
            color: "#1d4ed8",
            fillColor: "#3b82f6",
            fillOpacity: 0.9
          })
            .addTo(mapObjRef.current)
            .bindPopup("Drop-off Point");
        }
      }
    }
    syncMarkers();
    return () => {
      active = false;
    };
  }, [pickupLocation, dropoffLocation]);

  async function calculateQuote() {
    const p = pickupLocation.trim();
    const d = dropoffLocation.trim();

    if (!p || !d) {
      setQuoteError("Please mark Pickup (and Drop-off) on the map first.");
      setQuote(null);
      return;
    }

    setQuoteLoading(true);
    setQuoteError("");

    try {
      const response = await fetch(`${API}/api/calculate-quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          tourId,
          pickupLocation: p,
          dropoffLocation: d,
          tripType
        })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Could not calculate price quote");
      }

      setQuote(data);
    } catch (err) {
      setQuote(null);
      setQuoteError(err.message);
    } finally {
      setQuoteLoading(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!user || loading) return;

    const formData = new FormData(event.currentTarget);
    const p = pickupLocation.trim();
    const d = dropoffLocation.trim();

    if (!p || !d) {
      setMessage("Please select Pickup and Drop-off points on the map.");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const response = await fetch(`${API}/api/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          tourId,
          travelDate: formData.get("travelDate"),
          people: Number(formData.get("people")),
          pickupLocation: p,
          dropoffLocation: d,
          tripType,
          pickupDistrict
        })
      });

      if (response.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(`/tours/${tourId}`)}`);
        return;
      }

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.message || "Booking failed");
      }

      const bookingId = result.booking?.id;
      router.push(
        bookingId
          ? `/bookings?newBooking=${encodeURIComponent(bookingId)}`
          : "/bookings?success=1"
      );
      router.refresh();
    } catch (err) {
      setMessage("Error: " + err.message);
    } finally {
      setLoading(false);
    }
  }

  if (checking) return <p>Loading customer details...</p>;
  if (!user) return <p style={{ color: "#dc2626" }}>{message || "Checking login..."}</p>;

  const totalPreview = Number(quote?.pricing?.totalPrice ?? 0);
  const advancePreview = Number(
    quote?.pricing?.advanceAmount ?? Math.round(totalPreview * 0.1 * 100) / 100
  );
  const balancePreview = Number(
    quote?.pricing?.balanceAmount ??
      Math.max(0, Math.round((totalPreview - advancePreview) * 100) / 100)
  );

  return (
    <section id="booking" style={{ marginTop: "32px" }}>
      <h2>Book {tourName || "Your Tour"}</h2>

      <div
        style={{
          backgroundColor: "#eff6ff",
          border: "1px solid #93c5fd",
          borderRadius: "8px",
          padding: "12px 15px",
          marginBottom: "18px",
          fontSize: "14px"
        }}
      >
        <strong>Note:</strong> There is no base price. The price is calculated
        based on the road distance, trip type, and the driver's and
        optional translator's charges (10% advance to confirm, 90% on tour
        day).
      </div>

      <form onSubmit={handleSubmit} className="booking-form">
        <label>Full Name</label>
        <input type="text" value={user.name || ""} readOnly style={readOnlyStyle} />

        <label>Email Address</label>
        <input type="email" value={user.email || ""} readOnly style={readOnlyStyle} />

        <label>Travel Date</label>
        <input
          type="date"
          name="travelDate"
          min={new Date().toLocaleDateString("en-CA")}
          required
        />

        <label>Number of People</label>
        <input type="number" name="people" min="1" defaultValue="1" required />

        <label>Trip Type</label>
        <select
          value={tripType}
          onChange={(e) => {
            const val = e.target.value;
            setTripType(val);
            setQuote(null);
            if (val === "round-trip" && pickupLocation) {
              setDropoffLocation(pickupLocation);
            } else if (val === "one-way" && tourLocation) {
              setDropoffLocation(tourLocation);
            }
          }}
          required
        >
          <option value="round-trip">Round Trip (Two-Way)</option>
          <option value="one-way">One-Way Trip</option>
        </select>

        <label>Pickup District</label>
        <select
          value={pickupDistrict}
          onChange={(e) => setPickupDistrict(e.target.value)}
          required
        >
          <option value="">Select your district</option>
          {districts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        {/* MAP PICKER FOR PICKUP & DROP-OFF */}
        <div
          style={{
            marginTop: "12px",
            padding: "12px",
            border: "1px solid #cbd5e1",
            borderRadius: "8px",
            backgroundColor: "#f8fafc"
          }}
        >
          <div
            style={{
              display: "flex",
              gap: "8px",
              flexWrap: "wrap",
              alignItems: "center",
              marginBottom: "8px"
            }}
          >
            <strong style={{ fontSize: "13px" }}>Click Map to Set:</strong>
            <button
              type="button"
              onClick={() => setMapTarget("pickup")}
              style={{
                padding: "6px 12px",
                borderRadius: "6px",
                border: "none",
                cursor: "pointer",
                fontWeight: "bold",
                backgroundColor: mapTarget === "pickup" ? "#166534" : "#e2e8f0",
                color: mapTarget === "pickup" ? "white" : "#111827"
              }}
            >
              Pickup Pin
            </button>

            <button
              type="button"
              onClick={() => setMapTarget("dropoff")}
              style={{
                padding: "6px 12px",
                borderRadius: "6px",
                border: "none",
                cursor: "pointer",
                fontWeight: "bold",
                backgroundColor: mapTarget === "dropoff" ? "#1d4ed8" : "#e2e8f0",
                color: mapTarget === "dropoff" ? "white" : "#111827"
              }}
            >
              Drop-off Pin (Optional)
            </button>
          </div>

          <div
            ref={mapBoxRef}
            style={{
              width: "100%",
              height: "280px",
              borderRadius: "8px",
              overflow: "hidden",
              border: "1px solid #94a3b8"
            }}
          />

          <label style={{ marginTop: "10px", display: "block" }}>
            Pickup Point (Map Coordinates)
          </label>
          <input
            type="text"
            placeholder="Click map to pick pickup point (e.g. 7.2906, 80.6337)"
            value={pickupLocation}
            onChange={(e) => {
              const val = e.target.value;
              setPickupLocation(val);
              setQuote(null);
              if (tripType === "round-trip") setDropoffLocation(val);
            }}
            required
          />

          <label style={{ marginTop: "8px", display: "block" }}>
            Drop-off Point (Optional for Round-Trip; defaults to {tripType === "one-way" ? tourLocation || "Destination" : "Pickup"})
          </label>
          <input
            type="text"
            placeholder="Click Drop-off Pin on map or leave as set"
            value={dropoffLocation}
            onChange={(e) => {
              setDropoffLocation(e.target.value);
              setQuote(null);
            }}
            required
          />
        </div>

        <div style={{ marginTop: "10px" }}>
          <button
            type="button"
            onClick={calculateQuote}
            disabled={quoteLoading}
            style={{
              padding: "9px 14px",
              backgroundColor: "#0f766e",
              color: "white",
              border: "none",
              borderRadius: "6px",
              cursor: quoteLoading ? "not-allowed" : "pointer",
              fontWeight: "bold"
            }}
          >
            {quoteLoading ? "Calculating..." : "Calculate Driver & Route Price"}
          </button>
        </div>

        {quoteError && (
          <p style={{ color: "#dc2626", fontSize: "13px", marginTop: "8px" }}>
            {quoteError}
          </p>
        )}

        {/* DRIVER-STYLE BREAKDOWN (WITHOUT SEPARATE BASE PRICE LINE) */}
        {quote && (
          <div
            style={{
              marginTop: "12px",
              padding: "14px",
              backgroundColor: "#f0fdf4",
              border: "1px solid #86efac",
              borderRadius: "8px",
              fontSize: "14px"
            }}
          >
            <div style={{ fontWeight: "bold", color: "#166534", marginBottom: "6px" }}>
              Driver & Route Calculation
            </div>
            <div>
              Outbound Distance: <strong>{quote.metrics?.outboundKm ?? 0} km</strong> (Rs. 100/km)
            </div>
            {tripType === "round-trip" && (
              <div>
                Return Distance: <strong>{quote.metrics?.returnKm ?? 0} km</strong> (Rs. 100/km)
              </div>
            )}
            <div>
              Driver Pickup Rate: <strong>Rs. 70/km</strong> |{" "}
              {tripType === "one-way"
                ? "One-Way Driver Return: Rs. 40/km"
                : "Two-Way Driver Return: Rs. 0"}
            </div>
            <div style={{ fontSize: "15px", marginTop: "8px" }}>
              <strong>Estimated Total:</strong>{" "}
              <strong style={{ color: "#166534" }}>
                Rs. {totalPreview.toLocaleString("en-LK")}
              </strong>
            </div>
            <div style={{ color: "#b45309", marginTop: "4px" }}>
              <strong>10% Advance:</strong> Rs. {advancePreview.toLocaleString("en-LK")}{" "}
              | <strong>90% Balance:</strong> Rs. {balancePreview.toLocaleString("en-LK")}
            </div>
            <p
              style={{
                margin: "8px 0 0 0",
                fontSize: "12.5px",
                color: "#374151",
                lineHeight: "1.45"
              }}
            >
              * Note: There is no base price. The price is calculated from
              distance and trip type — driver pickup is charged at Rs. 70/km, and
              if the trip is one-way, driver return to base is charged at Rs.
              40/km (plus optional translator charges if selected).
            </p>
          </div>
        )}

        <button type="submit" disabled={loading} style={{ marginTop: "14px" }}>
          {loading ? "Submitting..." : "Submit Booking Request"}
        </button>
      </form>

      {message && (
        <p role="status" style={{ marginTop: "15px", color: "#dc2626" }}>
          {message}
        </p>
      )}
    </section>
  );
}

const readOnlyStyle = {
  backgroundColor: "#e8f0fe",
  color: "#111827",
  cursor: "not-allowed"
};