"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import AuthGuard from "../components/AuthGuard";
import RatingDisplay from "../components/RatingDisplay";

const API = "http://127.0.0.1:5000";

function parseLatLng(text) {
  if (!text) return null;
  const m = String(text).match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function DriverProfilePage() {
  const [profile, setProfile] = useState({
    name: "",
    vehicle: "",
    location: "",
    available: true
  });

  const [driverId, setDriverId] = useState(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const mapBoxRef = useRef(null);
  const mapObjRef = useRef(null);
  const markerRef = useRef(null);
  const editingRef = useRef(editing);

  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      try {
        const response = await fetch(`${API}/api/driver-profile`, {
          credentials: "include",
          cache: "no-store"
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.message || "Failed to load profile");
        }

        if (!active) return;

        setProfile({
          name: data.name || "",
          vehicle: data.vehicle || "",
          location: data.location || "",
          available: Boolean(data.available)
        });

        const profileDriverId = data.driverId ?? data.id;

        if (profileDriverId) {
          setDriverId(profileDriverId);
        } else {
          try {
            const meResponse = await fetch(`${API}/api/me`, {
              credentials: "include",
              cache: "no-store"
            });

            const meData = await meResponse.json();

            if (meResponse.ok && active) {
              const user = meData.user ?? meData;
              setDriverId(user.driverId ?? null);
            }
          } catch (sessionError) {
            console.error("Failed to load driver ID:", sessionError);
          }
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadProfile();

    return () => {
      active = false;
    };
  }, []);

  // Initialize Leaflet Map for viewing & updating Driver Base Location
  useEffect(() => {
    if (loading || !profile.name || !mapBoxRef.current) return;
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

      const initialCoords = parseLatLng(profile.location) || {
        lat: 7.2906,
        lng: 80.6337
      };

      const map = L.map(mapBoxRef.current, {
        center: [initialCoords.lat, initialCoords.lng],
        zoom: parseLatLng(profile.location) ? 12 : 8
      });
      mapObjRef.current = map;

      L.tileLayer("/api/map-tile?v=5&style=streets&z={z}&x={x}&y={y}", {
        attribution: "Map data © OpenStreetMap",
        maxZoom: 19
      }).addTo(map);

      if (parseLatLng(profile.location)) {
        markerRef.current = L.circleMarker(
          [initialCoords.lat, initialCoords.lng],
          {
            radius: 8,
            color: "#166534",
            fillColor: "#22c55e",
            fillOpacity: 0.9
          }
        )
          .addTo(map)
          .bindPopup("Driver Base Location");
      }

      map.on("click", (e) => {
        if (!editingRef.current) return;

        const lat = Number(e.latlng.lat.toFixed(4));
        const lng = Number(e.latlng.lng.toFixed(4));
        const coordStr = `${lat}, ${lng}`;

        setProfile((prev) => ({
          ...prev,
          location: coordStr
        }));

        if (markerRef.current) {
          markerRef.current.setLatLng([lat, lng]);
        } else {
          markerRef.current = L.circleMarker([lat, lng], {
            radius: 8,
            color: "#166534",
            fillColor: "#22c55e",
            fillOpacity: 0.9
          })
            .addTo(map)
            .bindPopup("Driver Base Location");
        }
      });

      setTimeout(() => map.invalidateSize(), 120);
    }

    initMap();

    return () => {
      cancelled = true;
      markerRef.current = null;
      if (mapObjRef.current) {
        mapObjRef.current.remove();
        mapObjRef.current = null;
      }
    };
  }, [loading, profile.name]);

  // Sync marker when coordinates change while editing
  useEffect(() => {
    let active = true;
    async function updateMarker() {
      const L = (await import("leaflet")).default;
      if (!active || !mapObjRef.current) return;

      const coords = parseLatLng(profile.location);
      if (!coords) return;

      if (markerRef.current) {
        markerRef.current.setLatLng([coords.lat, coords.lng]);
      } else {
        markerRef.current = L.circleMarker([coords.lat, coords.lng], {
          radius: 8,
          color: "#166534",
          fillColor: "#22c55e",
          fillOpacity: 0.9
        })
          .addTo(mapObjRef.current)
          .bindPopup("Driver Base Location");
      }
    }
    updateMarker();
    return () => {
      active = false;
    };
  }, [profile.location]);

  function handleChange(event) {
    const { name, value } = event.target;

    setProfile((previous) => ({
      ...previous,
      [name]: value
    }));
  }

  async function saveProfile(event) {
    event.preventDefault();

    setSaving(true);
    setMessage("");
    setError("");

    try {
      const response = await fetch(`${API}/api/driver-profile`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(profile)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to update profile");
      }

      setProfile({
        name: data.driver.name,
        vehicle: data.driver.vehicle,
        location: data.driver.location,
        available: Boolean(data.driver.available)
      });

      if (data.driver.driverId ?? data.driver.id) {
        setDriverId(data.driver.driverId ?? data.driver.id);
      }

      setMessage("Profile updated successfully!");
      setEditing(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const inputStyle = {
    width: "100%",
    padding: "12px",
    border: "1px solid #ccc",
    borderRadius: "6px",
    marginTop: "7px",
    marginBottom: "18px",
    boxSizing: "border-box"
  };

  return (
    <main
      style={{
        maxWidth: "700px",
        margin: "30px auto",
        padding: "20px",
        fontFamily: "Arial"
      }}
    >
      <Link href="/driver-dashboard">← Back to Driver Dashboard</Link>

      <h1>My Driver Profile</h1>

      <p>Manage your personal information, map base location, and availability.</p>

      {loading && <p>Loading profile...</p>}

      {error && (
        <p role="alert" style={{ color: "red" }}>
          {error}
        </p>
      )}

      {message && (
        <p role="status" style={{ color: "green" }}>
          {message}
        </p>
      )}

      {!loading && profile.name && (
        <div
          style={{
            border: "1px solid #ddd",
            borderRadius: "12px",
            padding: "25px",
            marginTop: "25px",
            backgroundColor: "#f9fafb"
          }}
        >
          <h2 style={{ marginTop: 0 }}>{profile.name}</h2>

          <p>
            Current Status:{" "}
            <strong
              style={{
                color: profile.available ? "green" : "red"
              }}
            >
              {profile.available ? "Available" : "Unavailable"}
            </strong>
          </p>

          <form onSubmit={saveProfile}>
            <label htmlFor="driverName">
              <strong>Driver Name</strong>
            </label>

            <input
              id="driverName"
              name="name"
              type="text"
              maxLength={100}
              required
              value={profile.name}
              onChange={handleChange}
              disabled={!editing || saving}
              style={inputStyle}
            />

            <label htmlFor="vehicle">
              <strong>Vehicle</strong>
            </label>

            <input
              id="vehicle"
              name="vehicle"
              type="text"
              maxLength={100}
              required
              value={profile.vehicle}
              onChange={handleChange}
              disabled={!editing || saving}
              style={inputStyle}
            />

            <label htmlFor="location">
              <strong>Base Location Coordinates (lat, lng)</strong>
            </label>

            <input
              id="location"
              name="location"
              type="text"
              maxLength={100}
              required
              value={profile.location}
              onChange={handleChange}
              disabled={!editing || saving}
              style={inputStyle}
            />

            <div style={{ marginBottom: "20px" }}>
              <div style={{ fontSize: "13px", color: "#374151", marginBottom: "6px" }}>
                {editing
                  ? "Click on the map to update your base location pin:"
                  : "Click 'Edit Profile' below to move your base location pin on the map:"}
              </div>
              <div
                ref={mapBoxRef}
                style={{
                  width: "100%",
                  height: "250px",
                  borderRadius: "8px",
                  border: "1px solid #94a3b8",
                  overflow: "hidden"
                }}
              />
            </div>

            <div
              style={{
                marginBottom: "25px",
                padding: "15px",
                backgroundColor: "#fff",
                borderRadius: "8px"
              }}
            >
              <label
                style={{
                  display: "flex",
                  gap: "12px",
                  alignItems: "center"
                }}
              >
                <input
                  type="checkbox"
                  checked={profile.available}
                  disabled={!editing || saving}
                  onChange={(event) =>
                    setProfile((previous) => ({
                      ...previous,
                      available: event.target.checked
                    }))
                  }
                />

                <strong>Available for Tour Requests</strong>
              </label>

              <p
                style={{
                  fontSize: "13px",
                  color: "#666"
                }}
              >
                Turn this off when you are not available for new tour requests.
              </p>
            </div>

            {!editing ? (
              <button
                type="button"
                onClick={() => {
                  setEditing(true);
                  setMessage("");
                }}
                style={{
                  backgroundColor: "#166534",
                  color: "white",
                  padding: "12px 25px",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer"
                }}
              >
                Edit Profile
              </button>
            ) : (
              <div
                style={{
                  display: "flex",
                  gap: "10px"
                }}
              >
                <button
                  type="submit"
                  disabled={saving}
                  style={{
                    backgroundColor: "#166534",
                    color: "white",
                    padding: "12px 25px",
                    border: "none",
                    borderRadius: "6px"
                  }}
                >
                  {saving ? "Saving..." : "Save Changes"}
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setEditing(false);
                    setMessage("");
                    setError("");
                    window.location.reload();
                  }}
                  style={{
                    padding: "12px 25px",
                    border: "1px solid #ccc",
                    borderRadius: "6px"
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
          </form>

          {/* DRIVER RATINGS AND REVIEWS */}
          <div
            style={{
              marginTop: "30px",
              padding: "20px",
              backgroundColor: "#ffffff",
              border: "1px solid #e5e7eb",
              borderRadius: "10px"
            }}
          >
            <h3 style={{ color: "#166534" }}>
              My Ratings & Customer Reviews
            </h3>

            {driverId ? (
              <RatingDisplay type="driver" personId={driverId} />
            ) : (
              <p style={{ color: "#6b7280" }}>
                Driver rating information is unavailable.
              </p>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

export default function ProtectedDriverProfile() {
  return (
    <AuthGuard role="driver">
      <DriverProfilePage />
    </AuthGuard>
  );
}