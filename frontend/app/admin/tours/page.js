"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const API = "http://127.0.0.1:5000";
const DEFAULT_IMAGE = "kandy.jpg";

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
  hambantota: { lat: 6.1241, lng: 81.1185 }
};

function parseLatLng(text) {
  if (!text) return null;
  const m = String(text).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (m) {
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat, lng };
    }
  }
  const key = String(text).trim().toLowerCase();
  if (TOWN_COORDS[key]) return TOWN_COORDS[key];
  for (const [name, coords] of Object.entries(TOWN_COORDS)) {
    if (key.includes(name)) return coords;
  }
  return null;
}

function splitTourPackedLocation(rawLocation) {
  const parts = String(rawLocation || "").split(" ||| ");
  return {
    location: (parts[0] || "").trim(),
    description: (parts[1] || "").trim(),
    image: (parts[2] || "").trim() || DEFAULT_IMAGE
  };
}

function combineTourPackedLocation(location, description, image) {
  const loc = String(location || "").trim();
  const desc = String(description || "").trim();
  const img = String(image || "").trim() || DEFAULT_IMAGE;
  return `${loc} ||| ${desc} ||| ${img}`;
}

const emptyForm = {
  name: "",
  location: "",
  description: "",
  image: DEFAULT_IMAGE
};

export default function AdminManageTours() {
  const router = useRouter();

  const [tours, setTours] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const mapBoxRef = useRef(null);
  const mapObjRef = useRef(null);
  const markerRef = useRef(null);

  async function loadTours() {
    const response = await fetch(`${API}/api/admin/tours`, {
      credentials: "include",
      cache: "no-store"
    });

    if (response.status === 401) {
      router.replace("/login");
      throw new Error("Please login first");
    }

    if (response.status === 403) {
      throw new Error("Admin access required");
    }

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Failed to load tours");
    }

    setTours(data);
  }

  useEffect(() => {
    let active = true;

    async function start() {
      try {
        await loadTours();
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

    start();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (loading || !mapBoxRef.current) return;

    let cancelled = false;
    let resizeTimer = null;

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

        setForm((prev) => ({
          ...prev,
          location: coordStr
        }));

        if (markerRef.current) {
          markerRef.current.setLatLng([lat, lng]);
        } else {
          markerRef.current = L.circleMarker([lat, lng], {
            radius: 9,
            color: "#15803d",
            fillColor: "#22c55e",
            fillOpacity: 0.95
          })
            .addTo(map)
            .bindPopup("Tour Location");
        }
      });

      resizeTimer = setTimeout(() => {
        if (!cancelled && mapObjRef.current && mapBoxRef.current) {
          mapObjRef.current.invalidateSize();
        }
      }, 120);
    }

    initMap();

    return () => {
      cancelled = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      markerRef.current = null;
      if (mapObjRef.current) {
        mapObjRef.current.remove();
        mapObjRef.current = null;
      }
    };
  }, [loading]);

  useEffect(() => {
    let active = true;

    async function syncMarker() {
      const L = (await import("leaflet")).default;
      if (!active || !mapObjRef.current) return;

      const coords = parseLatLng(form.location);
      if (coords) {
        if (markerRef.current) {
          markerRef.current.setLatLng([coords.lat, coords.lng]);
        } else {
          markerRef.current = L.circleMarker([coords.lat, coords.lng], {
            radius: 9,
            color: "#15803d",
            fillColor: "#22c55e",
            fillOpacity: 0.95
          })
            .addTo(mapObjRef.current)
            .bindPopup("Tour Location");
        }
        mapObjRef.current.setView([coords.lat, coords.lng], 11);
      } else if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
    }

    syncMarker();

    return () => {
      active = false;
    };
  }, [form.location]);

  function handleChange(event) {
    const { name, value } = event.target;

    setForm((previous) => ({
      ...previous,
      [name]: value
    }));
  }

  async function handleImageUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    setUploadingImage(true);
    setError("");
    setMessage("");

    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read image file"));
        reader.readAsDataURL(file);
      });

      const response = await fetch(`${API}/api/admin/upload-tour-image`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ dataUrl })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to upload image");
      }

      setForm((prev) => ({
        ...prev,
        image: data.fileName
      }));

      setMessage("Photo uploaded from PC!");
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingImage(false);
      event.target.value = "";
    }
  }

  function resetForm() {
    setForm(emptyForm);
    setEditingId(null);
  }

  function editTour(tour) {
    const parsed = splitTourPackedLocation(tour.location);

    setEditingId(tour.id);

    setForm({
      name: tour.name || "",
      location: parsed.location,
      description: tour.description || parsed.description,
      image: parsed.image || DEFAULT_IMAGE
    });

    setMessage("");
    setError("");

    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });
  }

  async function saveTour(event) {
    event.preventDefault();

    setSaving(true);
    setMessage("");
    setError("");

    const isEditing = editingId !== null;

    const url = isEditing
      ? `${API}/api/admin/tours/${editingId}`
      : `${API}/api/admin/tours`;

    const packedLocation = combineTourPackedLocation(
      form.location,
      form.description,
      form.image
    );

    try {
      const response = await fetch(url, {
        method: isEditing ? "PATCH" : "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name: form.name.trim(),
          location: packedLocation,
          price: 0
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to save tour");
      }

      await loadTours();

      resetForm();

      setMessage(
        isEditing
          ? "Tour updated successfully!"
          : "New tour added successfully!"
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function deleteTour(tour) {
    const confirmed = window.confirm(
      `Are you sure you want to delete "${tour.name}"?`
    );

    if (!confirmed) return;

    setDeletingId(tour.id);
    setMessage("");
    setError("");

    try {
      const response = await fetch(`${API}/api/admin/tours/${tour.id}`, {
        method: "DELETE",
        credentials: "include"
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to delete tour");
      }

      await loadTours();

      if (editingId === tour.id) {
        resetForm();
      }

      setMessage("Tour deleted successfully!");
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingId(null);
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

  const buttonStyle = {
    padding: "10px 18px",
    border: "none",
    borderRadius: "6px",
    cursor: "pointer"
  };

  const currentImageFile = form.image || DEFAULT_IMAGE;

  return (
    <main
      style={{
        maxWidth: "1050px",
        margin: "30px auto",
        padding: "20px",
        fontFamily: "Arial"
      }}
    >
      <Link
        href="/admin"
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
        ← Back to Admin Dashboard
      </Link>

      <h1>Manage Tour Packages</h1>

      <p>
        Add new tours, pick destinations on the map, upload photos from PC, and
        update location details.
      </p>

      {message && (
        <p role="status" style={{ color: "green", fontWeight: "bold" }}>
          {message}
        </p>
      )}

      {error && (
        <p role="alert" style={{ color: "red", fontWeight: "bold" }}>
          {error}
        </p>
      )}

      {!loading && (
        <div
          style={{
            backgroundColor: "#f9fafb",
            border: "1px solid #ddd",
            padding: "25px",
            borderRadius: "12px",
            marginTop: "25px"
          }}
        >
          <h2>{editingId !== null ? "Edit Tour" : "Add New Tour"}</h2>

          <div
            style={{
              backgroundColor: "#eff6ff",
              border: "1px solid #93c5fd",
              borderRadius: "8px",
              padding: "10px 14px",
              marginBottom: "18px",
              fontSize: "13.5px",
              color: "#1e3a8a"
            }}
          >
            <strong>Note:</strong> There is no base price for tours. Final trip
            pricing is calculated automatically based on road distance, trip
            type, driver, and optional translator charges.
          </div>

          <form onSubmit={saveTour}>
            <label htmlFor="tourName">
              <strong>Tour Name</strong>
            </label>

            <input
              id="tourName"
              name="name"
              type="text"
              required
              maxLength={100}
              value={form.name}
              onChange={handleChange}
              placeholder="Example: Nuwara Eliya Tour"
              style={inputStyle}
            />

            <label>
              <strong>Pick Tour Location on Map</strong>
            </label>
            <p
              style={{
                fontSize: "13px",
                color: "#4b5563",
                margin: "4px 0 8px 0"
              }}
            >
              Click anywhere on the map to set the destination coordinates, or
              type a location name below.
            </p>

            <div
              ref={mapBoxRef}
              style={{
                width: "100%",
                height: "300px",
                borderRadius: "8px",
                overflow: "hidden",
                border: "1px solid #94a3b8",
                marginBottom: "16px"
              }}
            />

            <label htmlFor="tourLocation">
              <strong>Location (Map Coordinates or Place Name)</strong>
            </label>

            <input
              id="tourLocation"
              name="location"
              type="text"
              required
              maxLength={60}
              value={form.location}
              onChange={handleChange}
              placeholder="Click map or enter location (e.g. 6.0327, 80.2151 or Galle)"
              style={inputStyle}
            />

            <label
              htmlFor="tourImageUpload"
              style={{ display: "block", marginBottom: "6px" }}
            >
              <strong>Upload Photo from PC (JPG / PNG / WEBP)</strong>
            </label>

            <input
              id="tourImageUpload"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploadingImage}
              onChange={handleImageUpload}
              style={{ marginBottom: "12px", display: "block" }}
            />

            {uploadingImage && (
              <p
                style={{
                  fontSize: "13px",
                  color: "#2563eb",
                  margin: "0 0 10px 0"
                }}
              >
                Uploading photo...
              </p>
            )}

            <div style={{ marginBottom: "18px" }}>
              <img
                src={`/images/${currentImageFile}`}
                alt={currentImageFile}
                style={{
                  width: "190px",
                  height: "115px",
                  objectFit: "cover",
                  borderRadius: "8px",
                  border: "1px solid #cbd5e1"
                }}
              />
              <span
                style={{
                  display: "block",
                  fontSize: "12px",
                  color: "#4b5563",
                  marginTop: "4px"
                }}
              >
                Current photo: /images/{currentImageFile}
              </span>
            </div>

            <label htmlFor="tourDescription">
              <strong>Location Description</strong>
            </label>

            <textarea
              id="tourDescription"
              name="description"
              rows={3}
              maxLength={170}
              value={form.description}
              onChange={handleChange}
              placeholder="Enter details about this location, highlights, scenery, or travel notes..."
              style={{
                ...inputStyle,
                resize: "vertical",
                fontFamily: "Arial"
              }}
            />

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "10px"
              }}
            >
              <button
                type="submit"
                disabled={saving || uploadingImage}
                style={{
                  ...buttonStyle,
                  backgroundColor: "#166534",
                  color: "white",
                  fontWeight: "bold"
                }}
              >
                {saving
                  ? "Saving..."
                  : editingId !== null
                  ? "Update Tour"
                  : "Add Tour"}
              </button>

              {editingId !== null && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={resetForm}
                  style={{
                    ...buttonStyle,
                    backgroundColor: "#e5e7eb"
                  }}
                >
                  Cancel Edit
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      <h2 style={{ marginTop: "35px" }}>Existing Tours ({tours.length})</h2>

      {loading && <p>Loading tours...</p>}

      {!loading && tours.length === 0 && <p>No tours found.</p>}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: "18px"
        }}
      >
        {tours.map((tour) => {
          const parsed = splitTourPackedLocation(tour.location);
          const descText = tour.description || parsed.description;
          const imgFile = parsed.image || DEFAULT_IMAGE;

          return (
            <div
              key={tour.id}
              style={{
                backgroundColor: "white",
                border: "1px solid #ddd",
                borderRadius: "12px",
                padding: "20px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between"
              }}
            >
              <div>
                <img
                  src={`/images/${imgFile}`}
                  alt={tour.name}
                  style={{
                    width: "100%",
                    height: "145px",
                    objectFit: "cover",
                    borderRadius: "8px",
                    marginBottom: "12px"
                  }}
                />

                <h3 style={{ marginTop: 0 }}>{tour.name}</h3>

                <p>
                  <strong>Tour ID:</strong> {tour.id}
                </p>

                <p>
                  <strong>Location:</strong> {parsed.location || "Not set"}
                </p>

                <p style={{ fontSize: "12.5px", color: "#64748b" }}>
                  <strong>Photo:</strong> /images/{imgFile}
                </p>

                {descText && (
                  <p
                    style={{
                      fontSize: "13.5px",
                      color: "#374151",
                      backgroundColor: "#f8fafc",
                      padding: "10px",
                      borderRadius: "6px",
                      border: "1px solid #e2e8f0",
                      lineHeight: "1.45"
                    }}
                  >
                    <strong>About Location:</strong> {descText}
                  </p>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  gap: "10px",
                  marginTop: "14px"
                }}
              >
                <button
                  type="button"
                  onClick={() => editTour(tour)}
                  style={{
                    ...buttonStyle,
                    backgroundColor: "#2563eb",
                    color: "white"
                  }}
                >
                  Edit
                </button>

                <button
                  type="button"
                  disabled={deletingId === tour.id}
                  onClick={() => deleteTour(tour)}
                  style={{
                    ...buttonStyle,
                    backgroundColor: "#dc2626",
                    color: "white"
                  }}
                >
                  {deletingId === tour.id ? "Deleting..." : "Delete"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}