"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

import AuthGuard from "../components/AuthGuard";
import LogoutButton from "../components/LogoutButton";

const API_URL = "http://127.0.0.1:5000";

function parseLatLng(val) {
  if (!val) return null;
  const m = String(val).match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function formatLocationDisplay(val) {
  if (!val) return "Not set";
  const coords = parseLatLng(val);
  if (!coords) return val;

  const hubs = [
    { name: "Colombo", lat: 6.9271, lng: 79.8612 },
    { name: "Kandy", lat: 7.2906, lng: 80.6337 },
    { name: "Pilimathalawa / Kandy West", lat: 7.271, lng: 80.562 },
    { name: "Peradeniya", lat: 7.2699, lng: 80.5938 },
    { name: "Katugastota", lat: 7.3236, lng: 80.6223 },
    { name: "Galle", lat: 6.0535, lng: 80.221 },
    { name: "Ella", lat: 6.8667, lng: 81.0466 },
    { name: "Sigiriya / Dambulla", lat: 7.957, lng: 80.7603 },
    { name: "Nuwara Eliya", lat: 6.9497, lng: 80.7891 },
    { name: "Jaffna", lat: 9.6615, lng: 80.0255 },
    { name: "Kurunegala", lat: 7.4863, lng: 80.3647 },
    { name: "Matara", lat: 5.9549, lng: 80.555 },
    { name: "Anuradhapura", lat: 8.3114, lng: 80.4037 },
    { name: "Negombo", lat: 7.2008, lng: 79.8737 }
  ];

  let nearest = null;
  let minDist = Infinity;
  for (const h of hubs) {
    const d = Math.hypot(coords.lat - h.lat, coords.lng - h.lng);
    if (d < minDist) {
      minDist = d;
      nearest = h.name;
    }
  }

  return nearest && minDist < 0.35
    ? `Near ${nearest} (${coords.lat}, ${coords.lng})`
    : `${coords.lat}, ${coords.lng}`;
}

function RouteMiniMap({
  pickupLocation,
  destinationLocation,
  dropoffLocation
}) {
  const mapRef = useRef(null);
  const pickupCoords = parseLatLng(pickupLocation);
  const destCoords = parseLatLng(destinationLocation);
  const dropoffCoords = parseLatLng(dropoffLocation);

  useEffect(() => {
    if (!mapRef.current || (!pickupCoords && !destCoords && !dropoffCoords)) {
      return;
    }
    let cancelled = false;
    let mapInstance = null;

    async function init() {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;

      if (!document.getElementById("leaflet-css-link")) {
        const link = document.createElement("link");
        link.id = "leaflet-css-link";
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        document.head.appendChild(link);
      }

      const center = pickupCoords || destCoords || dropoffCoords;
      mapInstance = L.map(mapRef.current, {
        center: [center.lat, center.lng],
        zoom: 12
      });

      L.tileLayer("/api/map-tile?v=5&style=streets&z={z}&x={x}&y={y}", {
        attribution: "Map data © OpenStreetMap",
        maxZoom: 19
      }).addTo(mapInstance);

      const points = [];

      if (pickupCoords) {
        points.push([pickupCoords.lat, pickupCoords.lng]);
        L.circleMarker([pickupCoords.lat, pickupCoords.lng], {
          radius: 9,
          color: "#14532d",
          weight: 2,
          fillColor: "#22c55e",
          fillOpacity: 0.95
        })
          .addTo(mapInstance)
          .bindPopup("1. Pickup Point");
      }

      if (destCoords) {
        points.push([destCoords.lat, destCoords.lng]);
        L.circleMarker([destCoords.lat, destCoords.lng], {
          radius: 9,
          color: "#9a3412",
          weight: 2,
          fillColor: "#f97316",
          fillOpacity: 0.95
        })
          .addTo(mapInstance)
          .bindPopup("2. Tour Destination / Stop");
      }

      if (dropoffCoords) {
        points.push([dropoffCoords.lat, dropoffCoords.lng]);
        L.circleMarker([dropoffCoords.lat, dropoffCoords.lng], {
          radius: 9,
          color: "#1e3a8a",
          weight: 2,
          fillColor: "#3b82f6",
          fillOpacity: 0.95
        })
          .addTo(mapInstance)
          .bindPopup("3. Drop-off Point");
      }

      if (points.length >= 2) {
        L.polyline(points, {
          color: "#2563eb",
          weight: 4,
          dashArray: "6, 6"
        }).addTo(mapInstance);

        mapInstance.fitBounds(points, { padding: [30, 30] });
      }

      setTimeout(() => mapInstance && mapInstance.invalidateSize(), 120);
    }

    init();

    return () => {
      cancelled = true;
      if (mapInstance) {
        mapInstance.remove();
      }
    };
  }, [pickupLocation, destinationLocation, dropoffLocation]);

  if (!pickupCoords && !destCoords && !dropoffCoords) return null;

  return (
    <div style={{ marginTop: "10px" }}>
      <div
        ref={mapRef}
        style={{
          width: "100%",
          height: "220px",
          borderRadius: "8px",
          border: "1px solid #86efac",
          overflow: "hidden"
        }}
      />

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "14px",
          marginTop: "6px",
          fontSize: "12px",
          color: "#374151"
        }}
      >
        {pickupCoords && <span>🟢 1. Pickup</span>}
        {destCoords && <span>🟠 2. Destination</span>}
        {dropoffCoords && <span>🔵 3. Drop-off</span>}
      </div>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "16px",
          marginTop: "6px"
        }}
      >
        {pickupCoords && (
          <a
            href={`https://www.google.com/maps?q=${pickupCoords.lat},${pickupCoords.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "inline-block",
              fontSize: "13px",
              color: "#15803d",
              fontWeight: "bold",
              textDecoration: "underline"
            }}
          >
            Open Pickup in Google Maps →
          </a>
        )}

        {destCoords && (
          <a
            href={`https://www.google.com/maps?q=${destCoords.lat},${destCoords.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "inline-block",
              fontSize: "13px",
              color: "#c2410c",
              fontWeight: "bold",
              textDecoration: "underline"
            }}
          >
            Open Destination in Google Maps →
          </a>
        )}

        {dropoffCoords && (
          <a
            href={`https://www.google.com/maps?q=${dropoffCoords.lat},${dropoffCoords.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "inline-block",
              fontSize: "13px",
              color: "#1d4ed8",
              fontWeight: "bold",
              textDecoration: "underline"
            }}
          >
            Open Drop-off in Google Maps →
          </a>
        )}
      </div>
    </div>
  );
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(
    remaining
  ).padStart(2, "0")}`;
}

function getRemainingTime(request, now) {
  if (request.status !== "Pending") {
    return 0;
  }

  const seconds = Number(request.remainingSeconds);

  if (
    request.remainingSeconds == null ||
    !Number.isFinite(seconds)
  ) {
    return null;
  }

  const elapsed = Math.max(
    0,
    (now - request.receivedAt) / 1000
  );

  return Math.max(0, Math.ceil(seconds - elapsed));
}

function getTripDetails(request) {
  const tripType =
    request.tripType || request.trip_type || "round-trip";
  const isOneWay = String(tripType).toLowerCase() === "one-way";
  const pickupLocation =
    request.pickupLocation || request.pickup_location || "";
  const pickupDistrict =
    request.pickupDistrict || request.pickup_district || "";
  const destination =
    request.customDestination ||
    request.custom_destination ||
    request.destination ||
    request.tourLocation ||
    request.tourName ||
    "";
  const dropoffLocation =
    request.dropoffLocation || request.dropoff_location || "";
  const driverPickupKm = Number(
    request.driverPickupKm ?? request.driver_pickup_km ?? 0
  );
  const outboundKm = Number(
    request.outboundKm ?? request.outbound_km ?? 0
  );
  const returnKm = Number(
    request.returnKm ?? request.return_km ?? 0
  );
  const rawDriverReturnKm = Number(
    request.driverReturnKm ?? request.driver_return_km ?? 0
  );
  const driverReturnKm = isOneWay ? rawDriverReturnKm : 0;

  const totalDistanceKm =
    Number(request.totalDistanceKm ?? request.total_distance_km) ||
    driverPickupKm + outboundKm + returnKm + driverReturnKm;

  const calculatedEarning =
    Math.round(
      (driverPickupKm * 70 +
        outboundKm * 100 +
        returnKm * 100 +
        driverReturnKm * 40) *
        100
    ) / 100;

  const driverEarning = Number(
    request.driverEarning ?? request.driver_earning ?? calculatedEarning
  );

  const driverAdvance10 = Number(
    request.driverAdvance10 ??
      Math.round(driverEarning * 0.1 * 100) / 100
  );

  const driverBalance90 = Number(
    request.driverBalance90 ??
      Math.round((driverEarning - driverAdvance10) * 100) / 100
  );

  const hasCustomRoute = Boolean(
    pickupLocation ||
      destination ||
      dropoffLocation ||
      totalDistanceKm > 0 ||
      String(request.tourId || "") === "custom"
  );

  return {
    tripType,
    isOneWay,
    pickupLocation,
    pickupDistrict,
    destination,
    dropoffLocation,
    driverPickupKm,
    outboundKm,
    returnKm,
    driverReturnKm,
    totalDistanceKm,
    driverEarning,
    driverAdvance10,
    driverBalance90,
    hasCustomRoute
  };
}

function DriverDashboard() {
  const [requests, setRequests] = useState([]);
  const [message, setMessage] = useState("Loading...");
  const [loadingId, setLoadingId] = useState(null);
  const [requestErrors, setRequestErrors] = useState({});

  const [driverProfile, setDriverProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState("");

  const [now, setNow] = useState(() => Date.now());

  async function loadDriverProfile() {
    try {
      setProfileError("");

      const response = await fetch(
        `${API_URL}/api/driver-profile`,
        {
          credentials: "include",
          cache: "no-store",
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.message || "Failed to load driver profile"
        );
      }

      setDriverProfile(result);
    } catch (error) {
      setProfileError(error.message);
    } finally {
      setProfileLoading(false);
    }
  }

  async function loadRequests() {
    try {
      const response = await fetch(
        `${API_URL}/api/driver-requests`,
        {
          credentials: "include",
          cache: "no-store",
        }
      );

      if (response.status === 401) {
        throw new Error("Please login first.");
      }

      if (response.status === 403) {
        throw new Error("Driver access required.");
      }

      if (!response.ok) {
        throw new Error("Failed to load requests");
      }

      const data = await response.json();
      const receivedAt = Date.now();

      setRequests(
        data.map((request) => ({
          ...request,
          receivedAt,
        }))
      );

      setNow(receivedAt);
      setMessage("");
    } catch (error) {
      setMessage("Error: " + error.message);
    }
  }

  useEffect(() => {
    loadDriverProfile();
    loadRequests();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      loadRequests();
    }, 15000);

    return () => clearInterval(interval);
  }, []);

  async function updateStatus(requestId, status) {
    setLoadingId(requestId);
    setMessage("");

    setRequestErrors((previous) => ({
      ...previous,
      [requestId]: "",
    }));

    try {
      const response = await fetch(
        `${API_URL}/api/driver-requests/${requestId}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify({ status }),
        }
      );

      const result = await response.json();

      if (response.status === 401) {
        throw new Error("Please login first.");
      }

      if (response.status === 403) {
        throw new Error("Access denied.");
      }

      if (!response.ok) {
        throw new Error(
          result.message || "Failed to update request"
        );
      }

      setRequests((previous) =>
        previous.map((request) =>
          Number(request.id) === Number(requestId)
            ? {
                ...request,
                ...result.request,
              }
            : request
        )
      );

      setMessage(result.message);

      if (status === "Accepted") {
        await loadDriverProfile();
        await loadRequests();
      }
    } catch (error) {
      setRequestErrors((previous) => ({
        ...previous,
        [requestId]: error.message,
      }));

      await loadRequests();
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <main
      style={{
        padding: "40px",
        fontFamily: "Arial",
        minHeight: "100vh",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "15px",
          marginBottom: "25px",
        }}
      >
        <Link href="/" className="back-btn">
          ← Back to Home
        </Link>

        <LogoutButton />
      </div>

      <h1>Driver Dashboard</h1>
      <Link
        href="/driver-profile"
        style={{
          display: "inline-block",
          padding: "10px 18px",
          backgroundColor: "#166534",
          color: "white",
          borderRadius: "6px",
          textDecoration: "none",
          marginBottom: "20px",
        }}
      >
        My Profile
      </Link>

      <p>Manage your driver profile and tour requests.</p>

      {/* Driver Profile */}
      <div
        style={{
          padding: "25px",
          border: "1px solid #ddd",
          borderRadius: "12px",
          marginTop: "25px",
          marginBottom: "30px",
          backgroundColor: "#f0fdf4",
          boxShadow: "0 3px 10px rgba(0,0,0,0.05)",
        }}
      >
        <h2 style={{ color: "#166534" }}>My Driver Profile</h2>

        {profileLoading && <p>Loading driver profile...</p>}

        {profileError && (
          <p style={{ color: "#dc2626" }}>Error: {profileError}</p>
        )}

        {driverProfile && (
          <>
            <p>
              <strong>Driver ID:</strong> {driverProfile.id}
            </p>
            <p>
              <strong>Name:</strong> {driverProfile.name}
            </p>
            <p>
              <strong>Vehicle:</strong> {driverProfile.vehicle}
            </p>
            <p>
              <strong>Location:</strong> {formatLocationDisplay(driverProfile.location)}
            </p>
            <p>
              <strong>Account Availability:</strong>{" "}
              <strong
                style={{
                  color: driverProfile.available ? "#166534" : "#dc2626",
                }}
              >
                {driverProfile.available ? "Active" : "Inactive"}
              </strong>
            </p>
            <p style={{ fontSize: "13px", color: "#64748b" }}>
              Trip availability is checked separately for each travel date.
            </p>
          </>
        )}
      </div>

      {/* Requests */}
      <h2>My Tour Requests</h2>

      {message && (
        <p
          style={{
            color: message.startsWith("Error") ? "#dc2626" : "#166534",
            fontWeight: "bold",
          }}
        >
          {message}
        </p>
      )}

      {requests.length === 0 && !message && (
        <p>No driver requests found.</p>
      )}

      {/* Request Cards */}
      {requests.map((request) => {
        const remaining = getRemainingTime(request, now);
        const expiredLocally =
          request.status === "Pending" && remaining === 0;
        const displayStatus = expiredLocally ? "Expired" : request.status;
        const canRespond =
          request.status === "Pending" && remaining !== 0;
        const isUrgent = remaining !== null && remaining <= 60;
        const trip = getTripDetails(request);

        return (
          <div
            key={request.id}
            className="tour-card"
            style={{
              padding: "25px",
              marginBottom: "20px",
              borderRadius: "12px",
            }}
          >
            <h3 style={{ color: "#166534" }}>
              {request.tourName || "Custom Map Tour"}
            </h3>

            <p>
              <strong>Request ID:</strong> {request.id}
            </p>

            <p>
              <strong>Booking ID:</strong> {request.bookingId}
            </p>

            <hr />

            <h4 style={{ color: "#166534" }}>Customer & Trip Details</h4>

            <p>
              <strong>Customer Name:</strong>{" "}
              {request.customerName || "Not available"}
            </p>

            <p>
              <strong>Travel Date:</strong>{" "}
              {request.travelDate || "Not available"}
            </p>

            <p>
              <strong>Number of Passengers:</strong>{" "}
              {request.people ?? "Not available"}
            </p>

            <p>
              <strong>Tour Package:</strong>{" "}
              {request.tourName || "Custom Map Tour"}
            </p>

            {trip.hasCustomRoute && (
              <div
                style={{
                  padding: "12px 14px",
                  backgroundColor: "#f0fdf4",
                  border: "1px solid #86efac",
                  borderRadius: "8px",
                  margin: "10px 0",
                  fontSize: "14px"
                }}
              >
                <div style={{ fontWeight: "bold", color: "#166534", marginBottom: "6px" }}>
                  Where to Go
                </div>
                <div>
                  <strong>1. Pickup:</strong>{" "}
                  {formatLocationDisplay(trip.pickupLocation)}
                  {trip.pickupDistrict ? ` [${trip.pickupDistrict}]` : ""}
                </div>
                <div>
                  <strong>2. Destination:</strong>{" "}
                  {formatLocationDisplay(trip.destination) || request.tourName || "Tour Destination"}
                </div>
                <div>
                  <strong>3. Drop-off:</strong>{" "}
                  {formatLocationDisplay(trip.dropoffLocation)}
                </div>

                <RouteMiniMap
                  pickupLocation={trip.pickupLocation}
                  destinationLocation={trip.destination}
                  dropoffLocation={trip.dropoffLocation}
                />
              </div>
            )}

            {/* DRIVER EARNINGS & DISTANCE BREAKDOWN */}
            <div
              style={{
                padding: "12px 14px",
                backgroundColor: "#eff6ff",
                border: "1px solid #93c5fd",
                borderRadius: "8px",
                margin: "10px 0",
                fontSize: "14px"
              }}
            >
              <div
                style={{
                  fontWeight: "bold",
                  color: "#1e40af",
                  marginBottom: "6px"
                }}
              >
                Driver Earnings & Distance Breakdown
              </div>

              <div>
                <strong>Trip Type:</strong>{" "}
                {trip.isOneWay
                  ? "One-Way Trip"
                  : "Round Trip (Two-Way)"}
              </div>

              <div>
                <strong>Driver Pickup:</strong> {trip.driverPickupKm} km × Rs. 70 ={" "}
                <strong>
                  Rs. {(trip.driverPickupKm * 70).toLocaleString("en-LK")}
                </strong>
              </div>

              <div>
                <strong>Outbound Trip:</strong> {trip.outboundKm} km × Rs. 100 ={" "}
                <strong>
                  Rs. {(trip.outboundKm * 100).toLocaleString("en-LK")}
                </strong>
              </div>

              {!trip.isOneWay && (
                <div>
                  <strong>Return Trip:</strong> {trip.returnKm} km × Rs. 100 ={" "}
                  <strong>
                    Rs. {(trip.returnKm * 100).toLocaleString("en-LK")}
                  </strong>
                </div>
              )}

              <div>
                <strong>Driver Return to Base:</strong>{" "}
                {trip.isOneWay
                  ? `${trip.driverReturnKm} km × Rs. 40 = Rs. ${(
                      trip.driverReturnKm * 40
                    ).toLocaleString("en-LK")}`
                  : "Rs. 0 (Two-Way Trip)"}
              </div>

              <div
                style={{
                  marginTop: "8px",
                  paddingTop: "8px",
                  borderTop: "1px solid #bfdbfe",
                  fontSize: "15px",
                  color: "#166534"
                }}
              >
                <strong>Total Driver Earning:</strong>{" "}
                <strong>
                  Rs. {trip.driverEarning.toLocaleString("en-LK")}
                </strong>{" "}
                <span style={{ fontSize: "12px", color: "#4b5563" }}>
                  ({trip.totalDistanceKm} km total)
                </span>
              </div>

              <div style={{ marginTop: "6px", color: "#b45309" }}>
                <strong>Online Advance Share (10%):</strong>{" "}
                <strong>
                  Rs. {trip.driverAdvance10.toLocaleString("en-LK")}
                </strong>
              </div>

              <div style={{ color: "#374151" }}>
                <strong>Tour Day Balance (90%):</strong>{" "}
                <strong>
                  Rs. {trip.driverBalance90.toLocaleString("en-LK")}
                </strong>
              </div>
            </div>

            <hr />

            <p>
              <strong>Driver:</strong> {request.driverName}
            </p>

            <p>
              <strong>Request Status:</strong>{" "}
              <strong
                style={{
                  color:
                    displayStatus === "Accepted"
                      ? "#166534"
                      : displayStatus === "Pending"
                      ? "#ca8a04"
                      : "#dc2626",
                }}
              >
                {displayStatus}
              </strong>
            </p>

            {request.status === "Pending" && !expiredLocally && (
              <div
                style={{
                  backgroundColor: isUrgent ? "#fee2e2" : "#eff6ff",
                  border: `1px solid ${
                    isUrgent ? "#fca5a5" : "#bfdbfe"
                  }`,
                  padding: "20px",
                  borderRadius: "10px",
                  textAlign: "center",
                  marginTop: "20px",
                  marginBottom: "20px",
                }}
              >
                <h4 style={{ marginTop: 0 }}>Time Remaining to Respond</h4>

                <div
                  style={{
                    fontSize: "42px",
                    fontWeight: "bold",
                    color: isUrgent ? "#dc2626" : "#2563eb",
                  }}
                >
                  {remaining === null
                    ? "Unavailable"
                    : formatTime(remaining)}
                </div>

                {remaining !== null && (
                  <div
                    style={{
                      height: "10px",
                      backgroundColor: "#e5e7eb",
                      borderRadius: "10px",
                      marginTop: "15px",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${(remaining / 600) * 100}%`,
                        height: "100%",
                        backgroundColor: isUrgent ? "#dc2626" : "#2563eb",
                        transition: "width 1s linear",
                      }}
                    />
                  </div>
                )}

                {isUrgent && (
                  <p style={{ color: "#dc2626", fontWeight: "bold" }}>
                    Hurry! Less than 1 minute left.
                  </p>
                )}

                {remaining === null && (
                  <p style={{ color: "#dc2626" }}>
                    Countdown data unavailable. Check the backend API.
                  </p>
                )}
              </div>
            )}

            {displayStatus === "Expired" && (
              <div
                style={{
                  padding: "15px",
                  backgroundColor: "#fee2e2",
                  color: "#991b1b",
                  borderRadius: "8px",
                  marginTop: "15px",
                }}
              >
                <strong>Request Expired</strong>
                <p>
                  The 10-minute response period has ended. This request can no
                  longer be accepted or rejected.
                </p>
              </div>
            )}

            {requestErrors[request.id] && (
              <p
                role="alert"
                style={{
                  color: "#b91c1c",
                  backgroundColor: "#fee2e2",
                  padding: "12px",
                  borderRadius: "8px",
                  fontWeight: "bold",
                  marginTop: "12px",
                }}
              >
                ⚠ {requestErrors[request.id]}
              </p>
            )}

            {canRespond && (
              <div
                style={{
                  display: "flex",
                  gap: "10px",
                  marginTop: "15px",
                }}
              >
                <button
                  className="details-btn"
                  disabled={loadingId !== null}
                  onClick={() => updateStatus(request.id, "Accepted")}
                >
                  {loadingId === request.id
                    ? "Processing..."
                    : "Accept"}
                </button>

                <button
                  className="details-btn"
                  style={{ backgroundColor: "#dc2626" }}
                  disabled={loadingId !== null}
                  onClick={() => updateStatus(request.id, "Rejected")}
                >
                  Reject
                </button>
              </div>
            )}
          </div>
        );
      })}
    </main>
  );
}

export default function ProtectedDriverDashboard() {
  return (
    <AuthGuard role="driver">
      <DriverDashboard />
    </AuthGuard>
  );
}