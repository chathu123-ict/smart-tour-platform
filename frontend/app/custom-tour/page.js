"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const API = "http://127.0.0.1:5000";

const DISTRICTS = [
  "Ampara", "Anuradhapura", "Badulla", "Batticaloa", "Colombo",
  "Galle", "Gampaha", "Hambantota", "Jaffna", "Kalutara",
  "Kandy", "Kegalle", "Kilinochchi", "Kurunegala", "Mannar",
  "Matale", "Matara", "Monaragala", "Mullaitivu", "Nuwara Eliya",
  "Polonnaruwa", "Puttalam", "Ratnapura", "Trincomalee", "Vavuniya"
];

const QUICK_PLACES = [
  { name: "Colombo", lat: 6.9271, lng: 79.8612, district: "Colombo" },
  { name: "Katunayake Airport", lat: 7.1808, lng: 79.8841, district: "Gampaha" },
  { name: "Kandy", lat: 7.2906, lng: 80.6337, district: "Kandy" },
  { name: "Sigiriya", lat: 7.957, lng: 80.7603, district: "Matale" },
  { name: "Nuwara Eliya", lat: 6.9497, lng: 80.7891, district: "Nuwara Eliya" },
  { name: "Ella", lat: 6.8667, lng: 81.0466, district: "Badulla" },
  { name: "Galle", lat: 6.0535, lng: 80.221, district: "Galle" },
  { name: "Mirissa", lat: 5.9483, lng: 80.4716, district: "Matara" },
  { name: "Yala", lat: 6.3698, lng: 81.5169, district: "Hambantota" },
  { name: "Anuradhapura", lat: 8.3114, lng: 80.4037, district: "Anuradhapura" },
  { name: "Trincomalee", lat: 8.5874, lng: 81.2152, district: "Trincomalee" },
  { name: "Jaffna", lat: 9.6615, lng: 80.0255, district: "Jaffna" }
];

export default function CustomTourPage() {
  const router = useRouter();
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersRef = useRef({ pickup: null, destination: null, dropoff: null, line: null });
  const activePinRef = useRef("pickup");
  const tripTypeRef = useRef("round-trip");

  const [activePin, setActivePin] = useState("pickup");
  const [mapStyle, setMapStyle] = useState("streets");
  const [mapReady, setMapReady] = useState(false);

  const [pickupLocation, setPickupLocation] = useState("");
  const [destinationLocation, setDestinationLocation] = useState("");
  const [dropoffLocation, setDropoffLocation] = useState("");
  const [pickupDistrict, setPickupDistrict] = useState("Colombo");
  const [tripType, setTripType] = useState("round-trip");
  const [travelDate, setTravelDate] = useState("");
  const [people, setPeople] = useState(2);

  const [quote, setQuote] = useState(null);
  const [calculating, setCalculating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    activePinRef.current = activePin;
  }, [activePin]);

  useEffect(() => {
    tripTypeRef.current = tripType;
  }, [tripType]);

  function selectCoordinate(coordText, districtName = null) {
    setError("");
    setQuote(null);

    const currentPin = activePinRef.current;
    const currentTrip = tripTypeRef.current;

    if (currentPin === "pickup") {
      setPickupLocation(coordText);
      if (districtName) setPickupDistrict(districtName);
      if (currentTrip === "round-trip") {
        setDropoffLocation(coordText);
      }
      setActivePin("destination");
    } else if (currentPin === "destination") {
      setDestinationLocation(coordText);
      if (currentTrip === "one-way") {
        setActivePin("dropoff");
      }
    } else {
      setDropoffLocation(coordText);
    }
  }

  // Initialize Leaflet Interactive Map
  useEffect(() => {
    let isMounted = true;

    if (!document.getElementById("leaflet-tile-fix")) {
      const style = document.createElement("style");
      style.id = "leaflet-tile-fix";
      style.textContent = `
        .leaflet-container { background-color: #aad3df !important; }
        .leaflet-container .leaflet-tile-pane img,
        .leaflet-container img.leaflet-tile {
          max-width: none !important;
          max-height: none !important;
          width: 256px !important;
          height: 256px !important;
          opacity: 1 !important;
          visibility: visible !important;
          display: block !important;
        }
      `;
      document.head.appendChild(style);
    }

    function createMap() {
      if (!isMounted || !mapContainerRef.current || mapInstanceRef.current || !window.L) {
        return;
      }

      const L = window.L;
      const map = L.map(mapContainerRef.current, {
        center: [7.8731, 80.7718],
        zoom: 8,
        minZoom: 6
      });

      map.on("click", (e) => {
        const lat = e.latlng.lat.toFixed(4);
        const lng = e.latlng.lng.toFixed(4);
        selectCoordinate(`${lat}, ${lng}`);
      });

      mapInstanceRef.current = map;
      setMapReady(true);

      setTimeout(() => {
        if (isMounted && mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
      }, 250);
    }

    if (!document.getElementById("leaflet-css")) {
      const link = document.createElement("link");
      link.id = "leaflet-css";
      link.rel = "stylesheet";
      link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(link);
    }

    if (window.L) {
      createMap();
    } else {
      let script = document.getElementById("leaflet-js");
      if (!script) {
        script = document.createElement("script");
        script.id = "leaflet-js";
        script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
        document.body.appendChild(script);
      }
      script.addEventListener("load", createMap);
    }

    return () => {
      isMounted = false;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Load / Switch Real Map Tiles via Fast Local Proxy
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = window.L;
    if (!map || !L || !mapReady) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const layer = L.tileLayer(
      `/api/map-tile?v=4&style=${mapStyle}&z={z}&x={x}&y={y}`,
      {
        attribution: "Map data © OpenStreetMap / Esri",
        maxZoom: 19
      }
    );

    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [mapReady, mapStyle]);

  // Draw Pickup (Green), Destination (Red), Drop-off (Blue) pins & route line
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = window.L;
    if (!map || !L || !mapReady) return;

    function parseLatLng(str) {
      const match = String(str || "")
        .trim()
        .match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (!match) return null;
      return [Number(match[1]), Number(match[2])];
    }

    const pCoords = parseLatLng(pickupLocation);
    const dCoords = parseLatLng(destinationLocation);
    const dropCoords = parseLatLng(dropoffLocation);

    ["pickup", "destination", "dropoff"].forEach((key) => {
      if (markersRef.current[key]) {
        map.removeLayer(markersRef.current[key]);
        markersRef.current[key] = null;
      }
    });

    if (markersRef.current.line) {
      map.removeLayer(markersRef.current.line);
      markersRef.current.line = null;
    }

    const points = [];

    if (pCoords) {
      markersRef.current.pickup = L.circleMarker(pCoords, {
        radius: 10,
        color: "#14532d",
        fillColor: "#22c55e",
        fillOpacity: 1
      })
        .addTo(map)
        .bindPopup("Pickup Location");
      points.push(pCoords);
    }

    if (dCoords) {
      markersRef.current.destination = L.circleMarker(dCoords, {
        radius: 11,
        color: "#7f1d1d",
        fillColor: "#ef4444",
        fillOpacity: 1
      })
        .addTo(map)
        .bindPopup("Tour Destination");
      points.push(dCoords);
    }

    if (dropCoords && (!pCoords || dropCoords[0] !== pCoords[0] || dropCoords[1] !== pCoords[1])) {
      markersRef.current.dropoff = L.circleMarker(dropCoords, {
        radius: 10,
        color: "#1e3a8a",
        fillColor: "#3b82f6",
        fillOpacity: 1
      })
        .addTo(map)
        .bindPopup("Drop-off Location");
      points.push(dropCoords);
    } else if (tripType === "round-trip" && pCoords && dCoords) {
      points.push(pCoords);
    }

    if (points.length >= 2) {
      markersRef.current.line = L.polyline(points, {
        color: "#dc2626",
        weight: 4,
        dashArray: "8, 6"
      }).addTo(map);
    }
  }, [mapReady, pickupLocation, destinationLocation, dropoffLocation, tripType]);

  function applyQuickPlace(place) {
    selectCoordinate(`${place.lat}, ${place.lng}`, place.district);
    if (mapInstanceRef.current) {
      mapInstanceRef.current.setView([place.lat, place.lng], 11);
    }
  }

  async function handleCheckRoute() {
    setError("");
    setQuote(null);

    const finalDropoff =
      tripType === "round-trip" && !dropoffLocation.trim()
        ? pickupLocation.trim()
        : dropoffLocation.trim();

    if (!pickupLocation.trim() || !destinationLocation.trim() || !finalDropoff) {
      setError("Please select Pickup, Tour Destination, and Drop-off locations on the map or enter place names.");
      return;
    }

    setCalculating(true);
    try {
      const response = await fetch(`${API}/api/calculate-quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tourId: "custom",
          pickupLocation: pickupLocation.trim(),
          customDestination: destinationLocation.trim(),
          dropoffLocation: finalDropoff,
          tripType
        })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Failed to calculate route");
      }

      setQuote(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setCalculating(false);
    }
  }

  async function handleBookCustomTour(e) {
    e.preventDefault();
    setError("");
    setSuccessMsg("");

    const finalDropoff =
      tripType === "round-trip" && !dropoffLocation.trim()
        ? pickupLocation.trim()
        : dropoffLocation.trim();

    if (!pickupLocation.trim() || !destinationLocation.trim() || !finalDropoff) {
      setError("Please complete all route locations first.");
      return;
    }

    if (!travelDate) {
      setError("Please select a travel date.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`${API}/api/bookings`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tourId: "custom",
          travelDate,
          people: Number(people),
          pickupLocation: pickupLocation.trim(),
          customDestination: destinationLocation.trim(),
          dropoffLocation: finalDropoff,
          tripType,
          pickupDistrict
        })
      });

      const data = await response.json();

      if (response.status === 401 || response.status === 403) {
        router.push("/login?next=%2Fcustom-tour");
        return;
      }

      if (!response.ok) {
        throw new Error(data.message || "Booking failed");
      }

      setSuccessMsg(
        `Custom Tour Booking #${data.booking.id} created! Redirecting to Booking Dashboard to select a driver...`
      );

      setTimeout(() => {
        router.push("/bookings");
      }, 1500);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const inputStyle = {
    width: "100%",
    padding: "10px",
    border: "1px solid #ccc",
    borderRadius: "6px",
    marginTop: "6px",
    marginBottom: "14px",
    boxSizing: "border-box"
  };

  return (
    <main style={{ maxWidth: "1100px", margin: "30px auto", padding: "20px", fontFamily: "Arial" }}>
    <a
  href="/"
  style={{
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    padding: "12px 20px",
    backgroundColor: "#166534",
    color: "white",
    borderRadius: "8px",
    textDecoration: "none",
    fontWeight: "bold",
    fontSize: "14px",
    marginBottom: "20px"
  }}
>
  ← Back to Home
</a>

      <h1>Customize Your Own Sri Lanka Tour on Map</h1>
      <p style={{ color: "#374151" }}>
        Zoom in and click any road, town, or attraction on the map to set your Pickup, Destination, and Drop-off points. Customer in-vehicle travel time must be <strong>12 hours or less</strong>.
      </p>

      {/* Active Pin Selector + Map View Switcher */}
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginBottom: "15px" }}>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => setActivePin("pickup")}
            style={{
              padding: "10px 16px",
              borderRadius: "6px",
              border: activePin === "pickup" ? "2px solid #166534" : "1px solid #ccc",
              backgroundColor: activePin === "pickup" ? "#dcfce7" : "white",
              fontWeight: "bold",
              cursor: "pointer"
            }}
          >
            1. Set Pickup Point {pickupLocation ? "✓" : ""}
          </button>

          <button
            type="button"
            onClick={() => setActivePin("destination")}
            style={{
              padding: "10px 16px",
              borderRadius: "6px",
              border: activePin === "destination" ? "2px solid #991b1b" : "1px solid #ccc",
              backgroundColor: activePin === "destination" ? "#fee2e2" : "white",
              fontWeight: "bold",
              cursor: "pointer"
            }}
          >
            2. Set Tour Destination {destinationLocation ? "✓" : ""}
          </button>

          <button
            type="button"
            onClick={() => setActivePin("dropoff")}
            style={{
              padding: "10px 16px",
              borderRadius: "6px",
              border: activePin === "dropoff" ? "2px solid #1e40af" : "1px solid #ccc",
              backgroundColor: activePin === "dropoff" ? "#dbeafe" : "white",
              fontWeight: "bold",
              cursor: "pointer"
            }}
          >
            3. Set Drop-off Point {dropoffLocation ? "✓" : ""}
          </button>
        </div>

        {/* Map View Toggle */}
        <div style={{ display: "flex", gap: "6px" }}>
          <button
            type="button"
            onClick={() => setMapStyle("streets")}
            style={{
              padding: "8px 12px",
              borderRadius: "6px",
              border: "1px solid #ccc",
              backgroundColor: mapStyle === "streets" ? "#111827" : "white",
              color: mapStyle === "streets" ? "white" : "#111827",
              fontWeight: "bold",
              cursor: "pointer"
            }}
          >
            Street Map
          </button>
          <button
            type="button"
            onClick={() => setMapStyle("satellite")}
            style={{
              padding: "8px 12px",
              borderRadius: "6px",
              border: "1px solid #ccc",
              backgroundColor: mapStyle === "satellite" ? "#111827" : "white",
              color: mapStyle === "satellite" ? "white" : "#111827",
              fontWeight: "bold",
              cursor: "pointer"
            }}
          >
            Satellite
          </button>
        </div>
      </div>

      {/* Quick City Buttons */}
      <div style={{ marginBottom: "15px", display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: "13px", fontWeight: "bold" }}>Quick Cities:</span>
        {QUICK_PLACES.map((place) => (
          <button
            key={place.name}
            type="button"
            onClick={() => applyQuickPlace(place)}
            style={{
              padding: "5px 10px",
              fontSize: "12px",
              borderRadius: "15px",
              border: "1px solid #d1d5db",
              backgroundColor: "#f9fafb",
              cursor: "pointer"
            }}
          >
            {place.name}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "25px" }}>
        {/* Left: Interactive Sri Lanka Map */}
        <div>
          <div
            ref={mapContainerRef}
            style={{
              width: "100%",
              height: "480px",
              borderRadius: "12px",
              border: "2px solid #166534",
              zIndex: 1
            }}
          />
          <p style={{ fontSize: "12px", color: "#6b7280", marginTop: "8px" }}>
            Green Pin = Pickup | Red Pin = Tour Destination | Blue Pin = Drop-off (Scroll mouse wheel to zoom in to streets)
          </p>
        </div>

        {/* Right: Trip Details & Quote */}
        <form
          onSubmit={handleBookCustomTour}
          style={{
            backgroundColor: "#f9fafb",
            padding: "22px",
            borderRadius: "12px",
            border: "1px solid #e5e7eb"
          }}
        >
          <h3 style={{ marginTop: 0, color: "#166534" }}>Custom Trip Details</h3>

          <label><strong>Trip Type:</strong></label>
          <select
            value={tripType}
            onChange={(e) => {
              const val = e.target.value;
              setTripType(val);
              setQuote(null);
              if (val === "round-trip" && pickupLocation) {
                setDropoffLocation(pickupLocation);
              }
            }}
            style={inputStyle}
          >
            <option value="round-trip">Round-Trip (Two-Way — Return to Pickup)</option>
            <option value="one-way">One-Way (Drop-off at Destination / Another City)</option>
          </select>

          <label><strong>Pickup Location (Map Coordinates or City):</strong></label>
          <input
            type="text"
            required
            placeholder="Click map or enter city (e.g., Colombo)"
            value={pickupLocation}
            onChange={(e) => {
              setPickupLocation(e.target.value);
              setQuote(null);
              if (tripType === "round-trip") setDropoffLocation(e.target.value);
            }}
            style={inputStyle}
          />

          <label><strong>Pickup District (For Driver Matching):</strong></label>
          <select
            value={pickupDistrict}
            onChange={(e) => setPickupDistrict(e.target.value)}
            style={inputStyle}
          >
            {DISTRICTS.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <label><strong>Tour Destination (Map Coordinates or City):</strong></label>
          <input
            type="text"
            required
            placeholder="Click map or enter destination (e.g., Ella)"
            value={destinationLocation}
            onChange={(e) => {
              setDestinationLocation(e.target.value);
              setQuote(null);
            }}
            style={inputStyle}
          />

          <label><strong>Drop-off Location:</strong></label>
          <input
            type="text"
            required
            placeholder="Click map or enter drop-off city"
            value={dropoffLocation}
            onChange={(e) => {
              setDropoffLocation(e.target.value);
              setQuote(null);
            }}
            style={inputStyle}
          />

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div>
              <label><strong>Travel Date:</strong></label>
              <input
                type="date"
                required
                value={travelDate}
                onChange={(e) => setTravelDate(e.target.value)}
                style={inputStyle}
              />
            </div>

            <div>
              <label><strong>People:</strong></label>
              <input
                type="number"
                min="1"
                max="20"
                required
                value={people}
                onChange={(e) => setPeople(e.target.value)}
                style={inputStyle}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleCheckRoute}
            disabled={calculating}
            style={{
              width: "100%",
              padding: "12px",
              backgroundColor: "#2563eb",
              color: "white",
              border: "none",
              borderRadius: "6px",
              fontWeight: "bold",
              cursor: "pointer",
              marginBottom: "14px"
            }}
          >
            {calculating ? "Calculating Road Distance..." : "Check Distance, 12-Hr Limit & Price"}
          </button>

          {error && (
            <p role="alert" style={{ color: "#dc2626", fontWeight: "bold", backgroundColor: "#fee2e2", padding: "10px", borderRadius: "6px" }}>
              {error}
            </p>
          )}

          {successMsg && (
            <p role="status" style={{ color: "#166534", fontWeight: "bold", backgroundColor: "#dcfce7", padding: "10px", borderRadius: "6px" }}>
              {successMsg}
            </p>
          )}

          {quote && (
            <div
              style={{
                backgroundColor: "white",
                border: "1px solid #bbf7d0",
                borderRadius: "8px",
                padding: "14px",
                marginBottom: "15px"
              }}
            >
              <p style={{ margin: "0 0 6px 0", color: "#166534", fontWeight: "bold" }}>
                ✓ Valid Day Tour ({quote.metrics.customerDurationHours} hrs / Max 12 hrs)
              </p>
              <p style={{ margin: "4px 0", fontSize: "14px" }}>
                <strong>Outbound Distance:</strong> {quote.metrics.outboundKm} km (Rs. {quote.pricing.breakdown.outboundCharge.toLocaleString("en-LK")})
              </p>
              {quote.metrics.returnKm > 0 && (
                <p style={{ margin: "4px 0", fontSize: "14px" }}>
                  <strong>Return Distance:</strong> {quote.metrics.returnKm} km (Rs. {quote.pricing.breakdown.customerReturnCharge.toLocaleString("en-LK")})
                </p>
              )}
              <p style={{ margin: "4px 0", fontSize: "14px" }}>
                <strong>Base Custom Service Fee:</strong> Rs. {quote.pricing.breakdown.basePrice.toLocaleString("en-LK")}
              </p>
              <p style={{ margin: "8px 0 4px 0", fontSize: "16px", fontWeight: "bold", color: "#111827" }}>
                Estimated Subtotal: Rs. {quote.pricing.totalPrice.toLocaleString("en-LK")}
              </p>
              <p style={{ margin: 0, fontSize: "12px", color: "#4b5563" }}>
                * {quote.note}
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            style={{
              width: "100%",
              padding: "14px",
              backgroundColor: "#166534",
              color: "white",
              border: "none",
              borderRadius: "6px",
              fontWeight: "bold",
              fontSize: "15px",
              cursor: submitting ? "not-allowed" : "pointer"
            }}
          >
            {submitting ? "Creating Booking..." : "Book Custom Tour & Select Driver"}
          </button>
        </form>
      </div>
    </main>
  );
}