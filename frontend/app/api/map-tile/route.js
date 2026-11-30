async function fetchTileWithTimeout(url, timeoutMs = 1200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "SmartTourSriLanka/1.0 (https://smarttour.lk)",
        Accept: "image/png,image/*;q=0.8,*/*;q=0.5"
      }
    });

    const contentType = res.headers.get("content-type") || "";
    if (!res.ok || !contentType.startsWith("image/")) {
      throw new Error(`Invalid tile: ${res.status}`);
    }

    const arrayBuffer = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const z = Number(searchParams.get("z"));
  const x = Number(searchParams.get("x"));
  const y = Number(searchParams.get("y"));
  const style = searchParams.get("style") === "satellite" ? "satellite" : "streets";

  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > 20
  ) {
    return new Response("Invalid tile coordinates", { status: 400 });
  }

  const providers =
    style === "satellite"
      ? [
          `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
          `https://mt1.google.com/vt/lyrs=y&x=${x}&y=${y}&z=${z}`
        ]
      : [
          `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
          `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`
        ];

  for (const url of providers) {
    try {
      const { buffer, contentType } = await fetchTileWithTimeout(url, 1200);
      return new Response(buffer, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=86400"
        }
      });
    } catch {
      // Next provider
    }
  }

  const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#dbeafe"/></svg>`;
  return new Response(fallbackSvg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "no-store"
    }
  });
}