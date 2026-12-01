"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";

import LogoutButton from "./components/LogoutButton";

const API = "http://127.0.0.1:5000";

function parseTourData(rawLocation) {
  const parts = String(rawLocation || "").split(" ||| ");
  return {
    location: (parts[0] || "").trim(),
    description: (parts[1] || "").trim(),
    savedImage: (parts[2] || "").trim()
  };
}

function getTourImageSrc(tour, cleanLocation, savedImage) {
  if (savedImage) {
    return `/images/${savedImage}`;
  }

  const combined = `${cleanLocation} ${tour?.name || ""}`.toLowerCase();
  const knownPlaces = ["sigiriya", "galle", "kandy", "ella", "nuwara-eliya", "colombo"];
  for (const place of knownPlaces) {
    const keyword = place.replace("-", " ");
    if (combined.includes(keyword) || combined.includes(place)) {
      return `/images/${place}.jpg`;
    }
  }
  const slug = cleanLocation.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug ? `/images/${slug}.jpg` : "/images/kandy.jpg";
}

export default function Home() {
  const [tours, setTours] = useState([]);
  const [user, setUser] = useState(null);
  const [checkingLogin, setCheckingLogin] = useState(true);
  const [loadingTours, setLoadingTours] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadPage() {
      try {
        const toursResponse = await fetch(`${API}/api/tours`, {
          cache: "no-store"
        });

        if (!toursResponse.ok) {
          throw new Error("Failed to load tours");
        }

        const toursData = await toursResponse.json();

        if (active) {
          setTours(toursData);
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      } finally {
        if (active) {
          setLoadingTours(false);
        }
      }

      try {
        const sessionResponse = await fetch(`${API}/api/me`, {
          credentials: "include",
          cache: "no-store"
        });

        if (sessionResponse.ok) {
          const sessionData = await sessionResponse.json();

          if (active) {
            setUser(sessionData.user || null);
          }
        } else {
          if (active) {
            setUser(null);
          }
        }
      } catch (err) {
        console.error("Session check error:", err);

        if (active) {
          setUser(null);
        }
      } finally {
        if (active) {
          setCheckingLogin(false);
        }
      }
    }

    loadPage();

    return () => {
      active = false;
    };
  }, []);

  const role = String(user?.role || "")
    .trim()
    .toLowerCase();

  const isCustomer = role === "customer";
  const isDriver = role === "driver";
  const isTranslator = role === "translator";
  const isGuest = !user;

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
          justifyContent: "flex-end",
          alignItems: "center",
          gap: "12px",
          marginBottom: "25px",
          flexWrap: "wrap"
        }}
      >
        {!checkingLogin && isGuest && (
          <>
            <Link
              href="/login"
              style={{
                padding: "10px 20px",
                backgroundColor: "#166534",
                color: "white",
                textDecoration: "none",
                borderRadius: "6px"
              }}
            >
              Login
            </Link>

            <Link
              href="/register"
              style={{
                padding: "10px 20px",
                backgroundColor: "#2563eb",
                color: "white",
                textDecoration: "none",
                borderRadius: "6px"
              }}
            >
              Register
            </Link>
          </>
        )}

        {!checkingLogin && user && (
          <>
            <span>
              Welcome, <strong>{user.name}</strong> ({user.role})
            </span>

            <LogoutButton />
          </>
        )}
      </div>

      <header className="navbar">
        <h2>Smart Tour</h2>

        <nav>
          <Link href="/">Home</Link>
          <a href="#tours">Tours</a>

          {!checkingLogin && (isCustomer || isGuest) && (
            <>
              <Link href="/custom-tour">Custom Map Tour</Link>
              <Link href="/drivers">Find Drivers</Link>
              <Link href="/translators">Find Translators</Link>
            </>
          )}

          {!checkingLogin && isCustomer && (
            <Link href="/bookings">Booking Dashboard</Link>
          )}

          {!checkingLogin && isGuest && (
            <Link href="/login?next=%2Fbookings">Booking Dashboard</Link>
          )}

          {!checkingLogin && isDriver && (
            <Link href="/driver-dashboard">Driver Dashboard</Link>
          )}

          {!checkingLogin && isTranslator && (
            <Link href="/translator-dashboard">Translator Dashboard</Link>
          )}
        </nav>
      </header>

      <h1>Welcome to Smart Tour Sri Lanka</h1>

      <p>Explore beautiful destinations in Sri Lanka!</p>

      <div
        style={{
          backgroundColor: "#f0fdf4",
          border: "1px solid #bbf7d0",
          borderRadius: "12px",
          padding: "22px",
          marginTop: "20px",
          marginBottom: "30px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "15px"
        }}
      >
        <div>
          <h3 style={{ margin: "0 0 6px 0", color: "#166534" }}>
            Want to Plan Your Own Route?
          </h3>
          <p style={{ margin: 0, color: "#374151" }}>
            Pick your own pickup, destination, and drop-off points directly on
            the Sri Lanka map (Max 12-hour customer drive time).
          </p>
        </div>

        <Link
          href="/custom-tour"
          className="details-btn"
          style={{ marginTop: 0, fontWeight: "bold" }}
        >
          Customize Trip on Map →
        </Link>
      </div>

      <h2 id="tours">Our Tour Packages</h2>

      {loadingTours && <p>Loading tours...</p>}

      {error && <p style={{ color: "red" }}>Error: {error}</p>}

      {!loadingTours && !error && tours.length === 0 && (
        <p>No tour packages available.</p>
      )}

      <div className="tour-grid">
        {tours.map((tour) => {
          const parsed = parseTourData(tour.location);
          const imageSrc = getTourImageSrc(
            tour,
            parsed.location,
            parsed.savedImage
          );

          return (
            <div key={tour.id} className="tour-card">
              <Image
                src={imageSrc}
                alt={tour.name}
                width={600}
                height={400}
                loading="eager"
                unoptimized
                className="tour-image"
              />

              <h3>{tour.name}</h3>

              <p>
                <strong>Location:</strong> {parsed.location || "Custom"}
              </p>

              {parsed.description && (
                <p
                  style={{
                    fontSize: "13.5px",
                    color: "#374151",
                    lineHeight: "1.45"
                  }}
                >
                  {parsed.description}
                </p>
              )}

              <p
                style={{
                  fontSize: "13px",
                  color: "#4b5563",
                  lineHeight: "1.45"
                }}
              >
                • Note: The price is calculated based on the road distance,
                trip type, and the driver&apos;s and optional translator&apos;s
                charges.
              </p>

              <Link href={`/tours/${tour.id}`} className="details-btn">
                View Details
              </Link>
            </div>
          );
        })}
      </div>
    </main>
  );
}