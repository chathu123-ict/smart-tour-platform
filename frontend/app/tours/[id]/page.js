import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import BookingForm from "../../components/BookingForm";
import AuthGuard from "../../components/AuthGuard";

function parseTourLocation(rawLocation) {
  const str = String(rawLocation || "");
  const sepIndex = str.indexOf(" ||| ");
  if (sepIndex === -1) {
    return { location: str.trim(), description: "" };
  }
  return {
    location: str.slice(0, sepIndex).trim(),
    description: str.slice(sepIndex + 5).trim()
  };
}

function getTourImageSrc(tour, cleanLocation) {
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

export default async function TourDetails({ params }) {
  await connection();
  const { id } = await params;

  const response = await fetch("http://127.0.0.1:5000/api/tours", {
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error("Failed to load tours");
  }

  const tours = await response.json();

  const tour = tours.find((item) => item.id === Number(id));

  if (!tour) {
    notFound();
  }

  const parsed = parseTourLocation(tour.location);
  const imageSrc = getTourImageSrc(tour, parsed.location);

  return (
    <main
      style={{
        padding: "40px",
        fontFamily: "Arial"
      }}
    >
      <Link href="/" className="back-btn">
        ← Back to Home
      </Link>

      <h1>{tour.name}</h1>

      <Image
        src={imageSrc}
        alt={tour.name}
        width={600}
        height={400}
        loading="eager"
        style={{
          width: "100%",
          maxWidth: "600px",
          height: "auto",
          borderRadius: "12px"
        }}
      />

      <h2>Tour Information</h2>

      <p>
        <strong>Destination:</strong> {parsed.location}
      </p>

      {parsed.description && (
        <p
          style={{
            maxWidth: "650px",
            fontSize: "15px",
            color: "#374151",
            lineHeight: "1.6",
            backgroundColor: "#f8fafc",
            padding: "14px",
            borderRadius: "8px",
            border: "1px solid #e2e8f0"
          }}
        >
          {parsed.description}
        </p>
      )}

      <div
        style={{
          backgroundColor: "#f0fdf4",
          padding: "15px",
          borderRadius: "8px",
          marginBottom: "20px",
          border: "1px solid #bbf7d0"
        }}
      >
        <p style={{ marginBottom: 0 }}>
          A <strong>10% advance deposit</strong> of the total trip price is
          required after driver acceptance to confirm the booking; the remaining{" "}
          <strong>90%</strong> is payable on tour day.
        </p>
      </div>

      <a href="#booking">Book Now</a>

      <div id="booking" style={{ marginTop: "25px" }}>
        <AuthGuard role="customer">
          <BookingForm
            tourId={tour.id}
            tourLocation={parsed.location || ""}
            tourName={tour.name || ""}
          />
        </AuthGuard>
      </div>
    </main>
  );
}