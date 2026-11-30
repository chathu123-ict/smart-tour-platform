
const express = require("express");
const cors = require("cors");
const sql = require("msnodesqlv8");
const connectionString = require("./db");
const bcrypt = require("bcryptjs");
const session = require("express-session");

const app = express();
const PORT = 5000;




const DRIVER_REQUEST_TIMEOUT_MINUTES = 10;

const fs = require("fs");
const path = require("path");



try {
  require("dotenv").config();
} catch {
  // Ignore if dotenv is already loaded
}

const {
  calculateRouteMetrics,
  MAX_CUSTOMER_TRIP_HOURS
} = require("./routing");
const {
  RATES,
  calculateTourPrice
} = require("./pricing");

function sqlQueryAsync(query, params = []) {
  return new Promise((resolve, reject) => {
    sql.query(connectionString, query, params, (error, rows) => {
      if (error) reject(error);
      else resolve(rows || []);
    });
  });
}

function parseBookingLocations(tourLocation, pickupLocation, dropoffLocation) {
  const rawDropoff = String(dropoffLocation || "").trim();
  if (
    String(tourLocation || "").trim().toLowerCase() === "custom" &&
    rawDropoff.startsWith("Destination: ")
  ) {
    const parts = rawDropoff.split("| Drop-off:");
    const dest = parts[0].replace("Destination:", "").trim();
    const drop = (parts[1] || pickupLocation).trim();
    return {
      actualTourLocation: dest || pickupLocation,
      actualDropoffLocation: drop
    };
  }

  return {
    actualTourLocation: tourLocation,
    actualDropoffLocation: rawDropoff || pickupLocation
  };
}

async function recalculateBookingPricing(bookingId) {
  const bookingRows = await sqlQueryAsync(
    `
      SELECT
        b.id,
        b.tourId,
        b.pickupLocation,
        b.dropoffLocation,
        b.tripType,
        t.location AS tourLocation
      FROM Bookings b
      INNER JOIN Tours t ON b.tourId = t.id
      WHERE b.id = ?
    `,
    [bookingId]
  );

  if (!bookingRows.length) return null;

  const booking = bookingRows[0];
  const { actualTourLocation, actualDropoffLocation } = parseBookingLocations(
    booking.tourLocation,
    booking.pickupLocation,
    booking.dropoffLocation
  );

  const driverRows = await sqlQueryAsync(
    `
      SELECT TOP (1)
        d.id AS driverId,
        d.location AS driverLocation
      FROM DriverRequests dr
      INNER JOIN Drivers d ON dr.driverId = d.id
      WHERE dr.bookingId = ?
        AND dr.status IN ('Accepted', 'Pending')
      ORDER BY
        CASE WHEN dr.status = 'Accepted' THEN 0 ELSE 1 END,
        dr.id DESC
    `,
    [bookingId]
  );

  const driverLocation = driverRows[0]?.driverLocation || null;

  const translatorRows = await sqlQueryAsync(
    `
      SELECT TOP (1)
        tr.translatorId,
        t.feePerDay
      FROM TranslatorRequests tr
      INNER JOIN Translators t ON tr.translatorId = t.id
      WHERE tr.bookingId = ?
        AND tr.status = 'Accepted'
      ORDER BY tr.id DESC
    `,
    [bookingId]
  );

  const translatorFee = Number(translatorRows[0]?.feePerDay || 0);
  const tripType =
    String(booking.tripType || "round-trip").trim().toLowerCase() === "one-way"
      ? "one-way"
      : "round-trip";

  const metrics = await calculateRouteMetrics({
    driverLocation,
    pickupLocation: booking.pickupLocation,
    tourLocation: actualTourLocation,
    dropoffLocation: actualDropoffLocation,
    tripType
  });

  const pricing = calculateTourPrice({
    tripType,
    basePrice: 0,
    driverPickupKm: metrics.driverPickupKm,
    outboundKm: metrics.outboundKm,
    returnKm: metrics.returnKm,
    extraPickupKm: metrics.extraPickupKm,
    driverReturnKm: metrics.driverReturnKm,
    translatorFee,
    customerDurationHours: metrics.customerDurationHours
  });

  await sqlQueryAsync(
    `
      UPDATE Bookings
      SET
        basePrice = 0,
        travelCharge = ?,
        totalPrice = ?,
        driverPickupKm = ?,
        outboundKm = ?,
        returnKm = ?,
        extraPickupKm = ?,
        driverReturnKm = ?
      WHERE id = ?
    `,
    [
      pricing.travelCharge,
      pricing.totalPrice,
      metrics.driverPickupKm,
      metrics.outboundKm,
      metrics.returnKm,
      metrics.extraPickupKm,
      metrics.driverReturnKm,
      bookingId
    ]
  );

  return { metrics, pricing };
}


function expirePendingDriverRequests() {
  const query = `
    UPDATE DriverRequests
    SET status = 'Expired'
    WHERE status = 'Pending'
      AND createdAt <= DATEADD(
        MINUTE,
        -${DRIVER_REQUEST_TIMEOUT_MINUTES},
        SYSDATETIME()
      );
  `;

  sql.query(connectionString, query, (error) => {
    if (error) {
      console.error("Driver Timeout Error:", error);
      return;
    }

    // Check for automatic fallback after expiry update
    assignFallbackDriverRequest();
  });
}



function assignFallbackDriverRequest() {
  const query = `
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @bookingId INT = NULL;
    DECLARE @driverId INT = NULL;
    DECLARE @travelDate DATE;
    DECLARE @requestId INT = NULL;

    BEGIN TRY
      BEGIN TRANSACTION;

      -- Find a booking that needs automatic fallback
      SELECT TOP (1)
        @bookingId = b.id,
        @travelDate = b.travelDate
      FROM Bookings b WITH (UPDLOCK, HOLDLOCK)
      WHERE b.status = 'Pending'

        -- Customer must give permission
        AND b.autoFallbackEnabled = 1

        -- Previous driver rejected or expired
        AND EXISTS (
          SELECT 1
          FROM DriverRequests dr
          WHERE dr.bookingId = b.id
            AND dr.status IN ('Rejected', 'Expired')
        )

        -- No active request for this booking
        AND NOT EXISTS (
          SELECT 1
          FROM DriverRequests dr
          WHERE dr.bookingId = b.id
            AND dr.status IN ('Pending', 'Accepted')
        )

        -- At least one eligible driver must exist
        AND EXISTS (
          SELECT 1
          FROM Drivers d
          WHERE d.available = 1

            -- Do not request the same driver again
            AND NOT EXISTS (
              SELECT 1
              FROM DriverRequests dr
              WHERE dr.bookingId = b.id
                AND dr.driverId = d.id
            )

            -- Driver must be free on travel date
            AND NOT EXISTS (
              SELECT 1
              FROM DriverRequests dr
              INNER JOIN Bookings otherBooking
                ON dr.bookingId = otherBooking.id
              WHERE dr.driverId = d.id
                AND dr.status = 'Accepted'
                AND otherBooking.travelDate = b.travelDate
            )
        )
      ORDER BY b.id ASC;

      IF @bookingId IS NOT NULL
      BEGIN

        -- Select an eligible fallback driver
        SELECT TOP (1)
          @driverId = d.id
        FROM Drivers d WITH (UPDLOCK, HOLDLOCK)
        WHERE d.available = 1

          -- Avoid previously requested drivers
          AND NOT EXISTS (
            SELECT 1
            FROM DriverRequests dr
            WHERE dr.bookingId = @bookingId
              AND dr.driverId = d.id
          )

          -- Avoid drivers booked on the same date
          AND NOT EXISTS (
            SELECT 1
            FROM DriverRequests dr
            INNER JOIN Bookings otherBooking
              ON dr.bookingId = otherBooking.id
            WHERE dr.driverId = d.id
              AND dr.status = 'Accepted'
              AND otherBooking.travelDate = @travelDate
          )
        ORDER BY d.id ASC;

        IF @driverId IS NOT NULL
        BEGIN

          -- Automatically send the new request
          INSERT INTO DriverRequests
            (bookingId, driverId, status)
          VALUES
            (@bookingId, @driverId, 'Pending');

          SET @requestId = SCOPE_IDENTITY();

        END
      END

      COMMIT TRANSACTION;

    END TRY
    BEGIN CATCH

      IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

      THROW;

    END CATCH;

    SELECT
      @bookingId AS bookingId,
      @driverId AS driverId,
      @requestId AS requestId;
  `;

  sql.query(connectionString, query, async (error, rows) => {
    if (error) {
      console.error("Automatic Fallback Error:", error);
      return;
    }

    const result = rows?.[0];

    if (result?.requestId && result?.bookingId) {
      console.log(
        `Automatic fallback request created: Booking ${result.bookingId}, Driver ${result.driverId}`
      );
      try {
        await recalculateBookingPricing(result.bookingId);
      } catch (calcErr) {
        console.error("Fallback Price Recalculation Error:", calcErr.message);
      }
    }
  });
}



// 1. MIDDLEWARE


app.use(cors({
  origin: "http://127.0.0.1:3000",
  credentials: true
}));


app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: false,
    sameSite: "lax",
    maxAge: 24 * 60 * 60 * 1000
  }
}));


// 2. AUTHENTICATION HELPERS


function requireLogin(req, res, next) {
  if (!req.session?.user) {
    return res.status(401).json({
      message: "Please login first"
    });
  }

  next();
}

function requireRole(role) {
  return (req, res, next) => {
    const user = req.session?.user;

    if (!user) {
      return res.status(401).json({
        message: "Please login first"
      });
    }

    if (String(user.role).toLowerCase() !== role) {
      return res.status(403).json({
        message: "Access denied"
      });
    }

    next();
  };
}

function getDriverId(req) {
  const id = Number(req.session?.user?.driverId);

  return Number.isInteger(id) && id > 0
    ? id
    : null;
}


// 3. HOME


app.get("/", (req, res) => {
  res.send("Smart Tour Backend is Running!");
});


// 4. GET ALL TOURS


// 4. GET ALL TOURS

app.get("/api/tours", (req, res) => {
  sql.query(
    connectionString,
    "SELECT * FROM Tours WHERE LOWER(location) <> 'custom' ORDER BY id ASC",
    (error, rows) => {
      if (error) {
        console.error("Tours Error:", error);

        return res.status(500).json({
          message: "Failed to load tours"
        });
      }

      res.json(rows);
    }
  );
});


// 4.1 PREVIEW LIVE ROUTE & PRICE QUOTE
app.post("/api/calculate-quote", async (req, res) => {
  try {
    const {
      tourId,
      pickupLocation,
      customDestination,
      dropoffLocation,
      tripType = "round-trip"
    } = req.body || {};

    if (!pickupLocation || !String(pickupLocation).trim()) {
      return res.status(400).json({
        message: "Pickup location is required"
      });
    }

    if (!["one-way", "round-trip"].includes(tripType)) {
      return res.status(400).json({
        message: "Trip type must be one-way or round-trip"
      });
    }

    let tourLocation = String(customDestination || "").trim();
    let tourName = "Custom Map Tour";

    if (tourId && String(tourId).toLowerCase() !== "custom") {
      const id = Number(tourId);
      if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ message: "Invalid tour ID" });
      }
      const tours = await sqlQueryAsync(
        "SELECT id, name, location FROM Tours WHERE id = ?",
        [id]
      );
      if (!tours.length) {
        return res.status(404).json({ message: "Tour not found" });
      }
      tourLocation = tours[0].location;
      tourName = tours[0].name;
    } else if (!tourLocation) {
      return res.status(400).json({
        message: "Please select a destination on the map"
      });
    }

    const metrics = await calculateRouteMetrics({
      driverLocation: null,
      pickupLocation: String(pickupLocation).trim(),
      tourLocation,
      dropoffLocation: String(dropoffLocation || "").trim(),
      tripType
    });

    if (metrics.exceedsMaxHours) {
      return res.status(400).json({
        message: `Customer travel time (${metrics.customerDurationHours} hrs) exceeds the maximum ${MAX_CUSTOMER_TRIP_HOURS}-hour limit for a one-day tour.`,
        metrics
      });
    }

    const pricing = calculateTourPrice({
      tripType,
      basePrice: 0,
      driverPickupKm: 0,
      outboundKm: metrics.outboundKm,
      returnKm: metrics.returnKm,
      extraPickupKm: 0,
      driverReturnKm: 0,
      translatorFee: 0,
      customerDurationHours: metrics.customerDurationHours
    });

    return res.json({
      tourName,
      tourLocation,
      rates: RATES,
      metrics,
      pricing,
      note: "No base fee. 10% of the total trip price is paid online as advance; driver pickup (Rs. 70/km) and return (Rs. 40/km) update once a driver is selected."
    });
  } catch (error) {
    console.error("Calculate Quote Error:", error.message);
    return res.status(400).json({
      message: error.message || "Failed to calculate route quote"
    });
  }
});



 // 5. REGISTER CUSTOMER / DRIVER / TRANSLATOR


app.post("/api/register", async (req, res) => {
  const {
    name,
    email,
    password,
    role = "Customer",
    vehicle,
    location,
    district,
    languages,
    feePerDay
  } = req.body || {};

  // Basic validation
  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof password !== "string"
  ) {
    return res.status(400).json({
      message: "Invalid registration details"
    });
  }

  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();

  const roles = {
    customer: "Customer",
    driver: "Driver",
    translator: "Translator"
  };

  const selectedRole =
    typeof role === "string"
      ? roles[role.trim().toLowerCase()]
      : null;

  if (!cleanName || cleanName.length > 100) {
    return res.status(400).json({
      message: "Invalid name"
    });
  }

  if (
    cleanEmail.length > 150 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
  ) {
    return res.status(400).json({
      message: "Invalid email address"
    });
  }

  if (
    password.length < 8 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    return res.status(400).json({
      message:
        "Password must be at least 8 characters and at most 72 bytes"
    });
  }

  if (!selectedRole) {
    return res.status(400).json({
      message: "Invalid account role"
    });
  }

  // Driver validation
  let cleanVehicle = "";
  let cleanLocation = "";
  let cleanDistrict = "";

  const validDistricts = [
    "Ampara",
    "Anuradhapura",
    "Badulla",
    "Batticaloa",
    "Colombo",
    "Galle",
    "Gampaha",
    "Hambantota",
    "Jaffna",
    "Kalutara",
    "Kandy",
    "Kegalle",
    "Kilinochchi",
    "Kurunegala",
    "Mannar",
    "Matale",
    "Matara",
    "Monaragala",
    "Mullaitivu",
    "Nuwara Eliya",
    "Polonnaruwa",
    "Puttalam",
    "Ratnapura",
    "Trincomalee",
    "Vavuniya"
  ];

  if (selectedRole === "Driver") {
    if (
      typeof vehicle !== "string" ||
      typeof location !== "string" ||
      typeof district !== "string"
    ) {
      return res.status(400).json({
        message: "Vehicle, location and district are required"
      });
    }

    cleanVehicle = vehicle.trim();
    cleanLocation = location.trim();
    cleanDistrict = district.trim();

    if (
      !cleanVehicle ||
      !cleanLocation ||
      cleanVehicle.length > 100 ||
      cleanLocation.length > 100
    ) {
      return res.status(400).json({
        message: "Invalid vehicle or location"
      });
    }

    if (!validDistricts.includes(cleanDistrict)) {
      return res.status(400).json({
        message: "Please select a valid driver district"
      });
    }
  }

  // Translator validation
  let cleanLanguages = "";
  let translatorFee = 0;

  if (selectedRole === "Translator") {
    if (typeof languages !== "string") {
      return res.status(400).json({
        message: "Languages are required"
      });
    }

    cleanLanguages = languages.trim();

    if (
      !cleanLanguages ||
      cleanLanguages.length > 300
    ) {
      return res.status(400).json({
        message: "Invalid languages"
      });
    }

    const feeText = String(feePerDay ?? "").trim();

    if (!/^\d+(?:\.\d{1,2})?$/.test(feeText)) {
      return res.status(400).json({
        message: "Invalid daily fee"
      });
    }

    translatorFee = Number(feeText);

    if (
      !Number.isFinite(translatorFee) ||
      translatorFee > 99999999.99
    ) {
      return res.status(400).json({
        message: "Invalid daily fee"
      });
    }
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @name NVARCHAR(100) = ?;
      DECLARE @email NVARCHAR(150) = ?;
      DECLARE @passwordHash NVARCHAR(255) = ?;
      DECLARE @role NVARCHAR(20) = ?;
      DECLARE @vehicle NVARCHAR(100) = ?;
      DECLARE @location NVARCHAR(100) = ?;
      DECLARE @district NVARCHAR(100) = ?;
      DECLARE @languages NVARCHAR(300) = ?;
      DECLARE @feePerDay DECIMAL(10,2) = ?;

      DECLARE @driverId INT = NULL;
      DECLARE @translatorId INT = NULL;
      DECLARE @newUserId INT = NULL;
      DECLARE @resultCode INT = 201;
      DECLARE @message NVARCHAR(200) = N'';

      BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS (
          SELECT 1
          FROM Users WITH (UPDLOCK, HOLDLOCK)
          WHERE email = @email
        )
        BEGIN
          SET @resultCode = 409;
          SET @message = N'Email already registered';
        END
        ELSE
        BEGIN

          -- Create driver profile
          IF @role = 'Driver'
          BEGIN
            INSERT INTO Drivers
              (name, vehicle, location, district, available)
            VALUES
              (@name, @vehicle, @location, @district, 1);

            SET @driverId =
              CONVERT(INT, SCOPE_IDENTITY());
          END

          -- Create translator profile
          IF @role = 'Translator'
          BEGIN
            INSERT INTO Translators
              (name, languages, feePerDay, available)
            VALUES
              (@name, @languages, @feePerDay, 1);

            SET @translatorId =
              CONVERT(INT, SCOPE_IDENTITY());
          END

          -- Create login account
          INSERT INTO Users
            (
              name,
              email,
              passwordHash,
              role,
              driverId,
              translatorId
            )
          VALUES
            (
              @name,
              @email,
              @passwordHash,
              @role,
              @driverId,
              @translatorId
            );

          SET @newUserId =
            CONVERT(INT, SCOPE_IDENTITY());

          SET @message = N'Registration successful!';
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        @resultCode AS resultCode,
        @message AS message,
        @newUserId AS id,
        @name AS name,
        @email AS email,
        @role AS role,
        @driverId AS driverId,
        @translatorId AS translatorId;
    `;

    sql.query(
      connectionString,
      query,
      [
        cleanName,
        cleanEmail,
        passwordHash,
        selectedRole,
        cleanVehicle,
        cleanLocation,
        cleanDistrict,
        cleanLanguages,
        translatorFee
      ],
      (error, rows) => {
        if (error) {
          console.error("Registration Error:", error);

          if (
            /2627|2601|duplicate|UNIQUE/i.test(
              error.message || ""
            )
          ) {
            return res.status(409).json({
              message: "Email already registered"
            });
          }

          return res.status(500).json({
            message: "Registration failed"
          });
        }

        const result = rows?.[0];

        if (!result) {
          return res.status(500).json({
            message: "No registration result returned"
          });
        }

        if (result.resultCode !== 201) {
          return res.status(result.resultCode).json({
            message: result.message
          });
        }

        return res.status(201).json({
          message: result.message,
          user: {
            id: result.id,
            name: result.name,
            email: result.email,
            role: result.role,
            driverId: result.driverId,
            translatorId: result.translatorId
          }
        });
      }
    );
  } catch (error) {
    console.error("Registration Error:", error);

    return res.status(500).json({
      message: "Registration failed"
    });
  }
});





// 6. LOGIN

app.post("/api/login", (req, res) => {
  const { email, password } = req.body;

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    return res.status(400).json({
      message: "Email and password are required"
    });
  }

  const cleanEmail = email.trim().toLowerCase();

  const query = `
    SELECT
      id,
      name,
      email,
      passwordHash,
      role,
      driverId,
      translatorId
    FROM Users
    WHERE email = ?
  `;

  sql.query(
    connectionString,
    query,
    [cleanEmail],
    async (error, rows) => {
      if (error) {
        console.error("Login Database Error:", error);

        return res.status(500).json({
          message: "Login failed"
        });
      }

      if (rows.length === 0) {
        return res.status(401).json({
          message: "Invalid email or password"
        });
      }

      const user = rows[0];

      try {
        const validPassword = await bcrypt.compare(
          password,
          user.passwordHash
        );

        if (!validPassword) {
          return res.status(401).json({
            message: "Invalid email or password"
          });
        }

        req.session.regenerate((sessionError) => {
          if (sessionError) {
            return res.status(500).json({
              message: "Failed to create session"
            });
          }

          req.session.user = {
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  driverId: user.driverId ?? null,
  translatorId: user.translatorId ?? null
};

          req.session.save((saveError) => {
            if (saveError) {
              return res.status(500).json({
                message: "Failed to save session"
              });
            }

            res.json({
              message: "Login successful!",
              user: req.session.user
            });
          });
        });

      } catch (error) {
        console.error("Login Error:", error);

        res.status(500).json({
          message: "Login failed"
        });
      }
    }
  );
});


// 7. CHECK SESSION


app.get("/api/me", requireLogin, (req, res) => {
  res.json({
    message: "Session active",
    user: req.session.user
  });
});


// 8. LOGOUT



app.post("/api/logout", (req, res) => {

  function finishLogout() {
    res.clearCookie("connect.sid", {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/"
    });

    return res.status(200).json({
      message: "Logged out successfully"
    });
  }

  // Already logged out
  if (!req.session?.user) {
    return finishLogout();
  }

  // Destroy active session
  req.session.destroy((error) => {
    if (error) {
      console.error("Logout Error:", error);

      return res.status(500).json({
        message: "Failed to destroy session"
      });
    }

    return finishLogout();
  });
});



// 9. CREATE BOOKING
app.post(
  "/api/bookings",
  requireRole("customer"),
  async (req, res) => {
    try {
      const {
        tourId,
        travelDate,
        people,
        pickupLocation,
        dropoffLocation,
        tripType,
        pickupDistrict,
        customDestination
      } = req.body || {};

      const user = req.session.user;
      const peopleCount = Number(people);
      const isCustomTour = String(tourId || "").toLowerCase() === "custom";
      const tourIdNumber = isCustomTour ? null : Number(tourId);

      const validDate =
        typeof travelDate === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(travelDate) &&
        Number.isFinite(Date.parse(travelDate)) &&
        new Date(travelDate).toISOString().slice(0, 10) === travelDate;

      if (
        (!isCustomTour && (!Number.isSafeInteger(tourIdNumber) || tourIdNumber < 1)) ||
        !Number.isSafeInteger(peopleCount) ||
        peopleCount < 1 ||
        !validDate
      ) {
        return res.status(400).json({
          message: "Invalid booking details"
        });
      }

      const validLocation = (value) =>
        typeof value === "string" &&
        value.trim().length > 0 &&
        value.trim().length <= 255;

      if (
        !validLocation(pickupLocation) ||
        !validLocation(dropoffLocation)
      ) {
        return res.status(400).json({
          message: "Please enter valid pickup and drop-off locations"
        });
      }

      const pickup = pickupLocation.trim();
      let dropoff = dropoffLocation.trim();

      if (!["one-way", "round-trip"].includes(tripType)) {
        return res.status(400).json({
          message: "Please select a valid trip type"
        });
      }

      const validDistricts = [
        "Ampara", "Anuradhapura", "Badulla", "Batticaloa", "Colombo",
        "Galle", "Gampaha", "Hambantota", "Jaffna", "Kalutara",
        "Kandy", "Kegalle", "Kilinochchi", "Kurunegala", "Mannar",
        "Matale", "Matara", "Monaragala", "Mullaitivu", "Nuwara Eliya",
        "Polonnaruwa", "Puttalam", "Ratnapura", "Trincomalee", "Vavuniya"
      ];

      if (
        typeof pickupDistrict !== "string" ||
        !validDistricts.includes(pickupDistrict)
      ) {
        return res.status(400).json({
          message: "Please select a valid pickup district"
        });
      }

      let tour;
      let targetTourLocation;

      if (isCustomTour) {
        const cleanDest = String(customDestination || "").trim();
        if (!cleanDest) {
          return res.status(400).json({
            message: "Please select your destination on the map"
          });
        }

        let customRows = await sqlQueryAsync(
          "SELECT TOP (1) id, name, location FROM Tours WHERE LOWER(location) = 'custom'"
        );

        if (!customRows.length) {
          customRows = await sqlQueryAsync(
            `
              INSERT INTO Tours (name, location, price)
              OUTPUT INSERTED.id, INSERTED.name, INSERTED.location
              VALUES ('Custom Map Tour', 'Custom', 0.00)
            `
          );
        }

        tour = customRows[0];
        targetTourLocation = cleanDest;
        dropoff = `Destination: ${cleanDest} | Drop-off: ${dropoff}`.slice(0, 255);
      } else {
        const tourRows = await sqlQueryAsync(
          "SELECT id, name, location FROM Tours WHERE id = ?",
          [tourIdNumber]
        );

        if (!tourRows.length) {
          return res.status(404).json({
            message: "Tour not found"
          });
        }

        tour = tourRows[0];
        targetTourLocation = tour.location;
      }

      const initialMetrics = await calculateRouteMetrics({
        driverLocation: null,
        pickupLocation: pickup,
        tourLocation: targetTourLocation,
        dropoffLocation: dropoffLocation.trim(),
        tripType
      });

      if (initialMetrics.exceedsMaxHours) {
        return res.status(400).json({
          message: `This trip requires ${initialMetrics.customerDurationHours} hours of customer driving time, which exceeds the 12-hour limit for a one-day tour.`
        });
      }

      const initialPricing = calculateTourPrice({
        tripType,
        basePrice: 0,
        driverPickupKm: 0,
        outboundKm: initialMetrics.outboundKm,
        returnKm: initialMetrics.returnKm,
        extraPickupKm: 0,
        driverReturnKm: 0,
        translatorFee: 0,
        customerDurationHours: initialMetrics.customerDurationHours
      });

      const inserted = await sqlQueryAsync(
        `
          INSERT INTO Bookings
          (
            tourId,
            name,
            email,
            travelDate,
            people,
            status,
            pickupLocation,
            dropoffLocation,
            tripType,
            pickupDistrict,
            basePrice,
            travelCharge,
            totalPrice,
            driverPickupKm,
            outboundKm,
            returnKm,
            extraPickupKm,
            driverReturnKm
          )
          OUTPUT INSERTED.id
          VALUES (?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, 0, 0)
        `,
        [
          tour.id,
          user.name,
          user.email,
          travelDate,
          peopleCount,
          pickup,
          dropoff,
          tripType,
          pickupDistrict,
          initialPricing.travelCharge,
          initialPricing.totalPrice,
          initialMetrics.outboundKm,
          initialMetrics.returnKm
        ]
      );

      return res.status(201).json({
        message: "Booking saved successfully!",
        booking: {
          id: inserted[0].id,
          tourId: tour.id,
          tourName: isCustomTour
            ? `Custom Tour (${targetTourLocation})`
            : tour.name,
          name: user.name,
          email: user.email,
          travelDate,
          people: peopleCount,
          status: "Pending",
          pickupLocation: pickup,
          dropoffLocation: dropoff,
          tripType,
          pickupDistrict,
          basePrice: 0,
          travelCharge: initialPricing.travelCharge,
          totalPrice: initialPricing.totalPrice,
          advanceAmount: initialPricing.advanceAmount,
          balanceAmount: initialPricing.balanceAmount,
          customerDurationHours: initialMetrics.customerDurationHours
        }
      });
    } catch (error) {
      console.error("Booking Error:", error);
      return res.status(500).json({
        message: error.message || "Failed to save booking"
      });
    }
  }
);



// 10. CUSTOMER BOOKINGS
app.get(
  "/api/bookings",
  requireRole("customer"),
  (req, res) => {
    const query = `
      SELECT
        b.id,
        b.tourId,
        t.name AS tourName,
        t.location AS tourLocation,
        b.name,
        b.email,
        CONVERT(VARCHAR(10), b.travelDate, 23) AS travelDate,
        b.people,
        b.status,
        b.pickupLocation,
        b.dropoffLocation,
        b.tripType,
        b.pickupDistrict,
        CAST(0 AS DECIMAL(10,2)) AS basePrice,
        b.travelCharge,
        b.totalPrice,
        b.driverPickupKm,
        b.outboundKm,
        b.returnKm,
        b.extraPickupKm,
        b.driverReturnKm,
        ISNULL((
          SELECT TOP (1) tr.feePerDay
          FROM TranslatorRequests reqTr
          INNER JOIN Translators tr ON reqTr.translatorId = tr.id
          WHERE reqTr.bookingId = b.id
            AND reqTr.status = 'Accepted'
          ORDER BY reqTr.id DESC
        ), 0) AS translatorFee
      FROM Bookings b
      INNER JOIN Tours t
        ON b.tourId = t.id
      WHERE LOWER(b.email) = ?
      ORDER BY b.id DESC
    `;

    sql.query(
      connectionString,
      query,
      [req.session.user.email.trim().toLowerCase()],
      (error, rows) => {
        if (error) {
          console.error("Bookings Error:", error);

          return res.status(500).json({
            message: "Failed to load bookings"
          });
        }

        const enriched = (rows || []).map((row) => {
          const total = Number(row.totalPrice || 0);
          const advanceAmount = Math.round(total * 0.1 * 100) / 100;
          const balanceAmount = Math.round((total - advanceAmount) * 100) / 100;
          const translatorFee = Number(row.translatorFee || 0);
          const translatorAdvance10 = Math.round(translatorFee * 0.1 * 100) / 100;
          const translatorBalance90 =
            Math.round((translatorFee - translatorAdvance10) * 100) / 100;

          return {
            ...row,
            basePrice: 0,
            advanceAmount,
            balanceAmount,
            translatorAdvance10,
            translatorBalance90
          };
        });

        res.json(enriched);
      }
    );
  }
);


// 10.1 CONFIRM BOOKING WITH 10% ADVANCE PAYMENT
app.post(
  "/api/bookings/:id/confirm-advance",
  requireRole("customer"),
  async (req, res) => {
    try {
      const bookingId = Number(req.params.id);
      if (!Number.isSafeInteger(bookingId) || bookingId < 1) {
        return res.status(400).json({ message: "Invalid booking ID" });
      }

      const email = req.session.user.email.trim().toLowerCase();

      const bookings = await sqlQueryAsync(
        `
          SELECT id, status, totalPrice
          FROM Bookings
          WHERE id = ? AND LOWER(email) = ?
        `,
        [bookingId, email]
      );

      if (!bookings.length) {
        return res.status(404).json({ message: "Booking not found" });
      }

      const booking = bookings[0];

      if (booking.status === "Confirmed") {
        return res.status(409).json({
          message: "This booking is already confirmed."
        });
      }

      if (booking.status !== "Pending") {
        return res.status(409).json({
          message: "Only pending bookings can be confirmed."
        });
      }

      const acceptedDrivers = await sqlQueryAsync(
        `
          SELECT TOP (1) id, driverId
          FROM DriverRequests
          WHERE bookingId = ? AND status = 'Accepted'
        `,
        [bookingId]
      );

      if (!acceptedDrivers.length) {
        return res.status(409).json({
          message:
            "Please wait until a driver accepts your request before paying the 10% advance."
        });
      }

      const updated = await recalculateBookingPricing(bookingId);
      const totalPrice = Number(
        updated?.pricing?.totalPrice || booking.totalPrice || 0
      );

      if (totalPrice <= 0) {
        return res.status(400).json({
          message: "Unable to confirm booking without a valid price calculation."
        });
      }

      const advanceAmount = Math.round(totalPrice * 0.1 * 100) / 100;
      const balanceAmount = Math.round((totalPrice - advanceAmount) * 100) / 100;

      await sqlQueryAsync(
        `
          UPDATE Bookings
          SET status = 'Confirmed'
          WHERE id = ? AND status = 'Pending'
        `,
        [bookingId]
      );

      const receiptId = `ADV-${bookingId}-${Date.now().toString().slice(-6)}`;

      return res.json({
        message: `10% Advance Payment (Rs. ${advanceAmount.toLocaleString("en-LK")}) received! Booking #${bookingId} is now Confirmed.`,
        receipt: {
          receiptId,
          bookingId,
          status: "Confirmed",
          totalPrice,
          advancePaid: advanceAmount,
          remainingBalance: balanceAmount
        }
      });
    } catch (error) {
      console.error("Confirm Advance Error:", error);
      return res.status(500).json({
        message: error.message || "Failed to process 10% advance confirmation"
      });
    }
  }
);


 // 11.1 GET DRIVERS - DISTRICT MATCHING

function extractLatLngCoords(val) {
  if (!val) return null;
  const m = String(val).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function getTownCoords(placeName) {
  if (!placeName) return null;
  const key = String(placeName).trim().toLowerCase();
  const towns = {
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

  if (towns[key]) return towns[key];
  for (const [name, coords] of Object.entries(towns)) {
    if (key.includes(name)) return coords;
  }
  return null;
}

function calcStraightLineKm(a, b) {
  if (!a || !b) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(km * 10) / 10;
}

app.get("/api/drivers", (req, res) => {
  const { bookingId, travelDate } = req.query;

  function loadDrivers(selectedDistrict, selectedPickupLocation, selectedDate) {
    const query = `
      WITH DriverAvailability AS (
        SELECT
          d.id,
          d.name,
          d.vehicle,
          d.location,
          d.district,
          d.available,

          CASE
            WHEN ? IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM DriverRequests dr
                INNER JOIN Bookings b
                  ON dr.bookingId = b.id
                WHERE dr.driverId = d.id
                  AND dr.status = 'Accepted'
                  AND b.status <> 'Cancelled'
                  AND b.travelDate = TRY_CONVERT(DATE, ?)
              )
            THEN CAST(0 AS BIT)
            ELSE d.available
          END AS availableForDate

        FROM Drivers d
      )

      SELECT
        *,
        CASE
          WHEN district = ? THEN 1
          ELSE 0
        END AS sameDistrict

      FROM DriverAvailability

      ORDER BY
        availableForDate DESC,
        CASE
          WHEN district = ? THEN 0
          ELSE 1
        END,
        id ASC;
    `;

    sql.query(
      connectionString,
      query,
      [
        selectedDate,
        selectedDate,
        selectedDistrict,
        selectedDistrict
      ],
      (error, rows) => {
        if (error) {
          console.error("Drivers Error:", error);

          return res.status(500).json({
            message: "Failed to load drivers"
          });
        }

        const pickupCoords =
          extractLatLngCoords(selectedPickupLocation) ||
          getTownCoords(selectedPickupLocation) ||
          getTownCoords(selectedDistrict);

        const enriched = (rows || []).map((driver) => {
          const driverCoords =
            extractLatLngCoords(driver.location) ||
            getTownCoords(driver.location) ||
            getTownCoords(driver.district);

          const distanceFromPickupKm =
            pickupCoords && driverCoords
              ? calcStraightLineKm(pickupCoords, driverCoords)
              : null;

          return {
            ...driver,
            available: Boolean(driver.available),
            availableForDate: Boolean(driver.availableForDate),
            sameDistrict: Boolean(driver.sameDistrict),
            distanceFromPickupKm
          };
        });

        enriched.sort((a, b) => {
          if (a.availableForDate !== b.availableForDate) {
            return a.availableForDate ? -1 : 1;
          }

          if (
            a.distanceFromPickupKm != null &&
            b.distanceFromPickupKm != null
          ) {
            if (a.distanceFromPickupKm !== b.distanceFromPickupKm) {
              return a.distanceFromPickupKm - b.distanceFromPickupKm;
            }
          } else if (a.distanceFromPickupKm != null) {
            return -1;
          } else if (b.distanceFromPickupKm != null) {
            return 1;
          }

          if (a.sameDistrict !== b.sameDistrict) {
            return a.sameDistrict ? -1 : 1;
          }

          return Number(a.id) - Number(b.id);
        });

        return res.json(enriched);
      }
    );
  }

  // If a booking ID is supplied, read its district, pickup & date
  // securely from the database.
  if (bookingId !== undefined) {
    const id = Number(bookingId);
    const user = req.session?.user;

    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        message: "Invalid booking ID"
      });
    }

    if (!user) {
      return res.status(401).json({
        message: "Please login first"
      });
    }

    if (String(user.role).toLowerCase() !== "customer") {
      return res.status(403).json({
        message: "Customer access required"
      });
    }

    const bookingQuery = `
      SELECT
        pickupDistrict,
        pickupLocation,
        CONVERT(VARCHAR(10), travelDate, 23) AS travelDate
      FROM Bookings
      WHERE id = ?
        AND LOWER(email) = ?
        AND status <> 'Cancelled'
    `;

    return sql.query(
      connectionString,
      bookingQuery,
      [id, user.email.trim().toLowerCase()],
      (error, rows) => {
        if (error) {
          console.error("Booking Lookup Error:", error);

          return res.status(500).json({
            message: "Failed to load booking information"
          });
        }

        if (!rows?.length) {
          return res.status(404).json({
            message: "Active booking not found"
          });
        }

        const booking = rows[0];

        return loadDrivers(
          booking.pickupDistrict || null,
          booking.pickupLocation || null,
          booking.travelDate
        );
      }
    );
  }

  // Keep the original driver listing working.
  if (travelDate !== undefined) {
    const validDate =
      typeof travelDate === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(travelDate) &&
      !Number.isNaN(Date.parse(travelDate)) &&
      new Date(travelDate).toISOString().slice(0, 10) === travelDate;

    if (!validDate) {
      return res.status(400).json({
        message: "Invalid travel date"
      });
    }
  }

  return loadDrivers(null, null, travelDate || null);
});




 // 11.2 GET ALL TRANSLATORS

app.get("/api/translators", (req, res) => {
  const { language, travelDate } = req.query;

  // Validate language
  if (
    language !== undefined &&
    (typeof language !== "string" ||
      !language.trim() ||
      language.length > 100)
  ) {
    return res.status(400).json({
      message: "Invalid language"
    });
  }

  // Validate travel date
  if (travelDate !== undefined) {
    if (
      typeof travelDate !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(travelDate) ||
      !Number.isFinite(Date.parse(travelDate)) ||
      new Date(travelDate).toISOString().slice(0, 10) !== travelDate
    ) {
      return res.status(400).json({
        message: "Invalid travel date"
      });
    }
  }

  const query = `
    SELECT
      t.id,
      t.name,
      t.languages,
      t.feePerDay,
      t.available,

      CASE
        WHEN ? IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM TranslatorRequests tr
            INNER JOIN Bookings b
              ON tr.bookingId = b.id
            WHERE tr.translatorId = t.id
              AND tr.status = 'Accepted'
              AND b.status <> 'Cancelled'
              AND b.travelDate = TRY_CONVERT(DATE, ?)
          )
        THEN CAST(0 AS BIT)
        ELSE t.available
      END AS availableForDate

    FROM Translators t
    ORDER BY t.id
  `;

  sql.query(
    connectionString,
    query,
    [travelDate || null, travelDate || null],
    (error, rows) => {
      if (error) {
        console.error("Translators Error:", error);

        return res.status(500).json({
          message: "Failed to load translators"
        });
      }

      let translators = rows.map((translator) => ({
        ...translator,
        available: Boolean(translator.available),
        availableForDate: Boolean(translator.availableForDate)
      }));

      // Filter by selected language
      if (language) {
        const selectedLanguage = language.trim().toLowerCase();

        translators = translators.filter((translator) => {
          const supportedLanguages = String(
            translator.languages || ""
          )
            .split(",")
            .map((item) => item.trim().toLowerCase());

          return supportedLanguages.includes(selectedLanguage);
        });
      }

      res.json(translators);
    }
  );
});





// 12.1 CREATE DRIVER REQUEST






app.post(
  "/api/driver-requests",
  requireRole("customer"),
  (req, res) => {
    const {
      bookingId,
      driverId,
      autoFallbackEnabled = false
    } = req.body;

    const bookingIdNumber = Number(bookingId);
    const driverIdNumber = Number(driverId);

    if (
      !Number.isInteger(bookingIdNumber) ||
      bookingIdNumber < 1 ||
      !Number.isInteger(driverIdNumber) ||
      driverIdNumber < 1
    ) {
      return res.status(400).json({
        message: "Invalid booking or driver ID"
      });
    }

    // Validate customer's permission
    if (typeof autoFallbackEnabled !== "boolean") {
      return res.status(400).json({
        message: "Invalid automatic fallback permission"
      });
    }

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @bookingId INT = ?;
      DECLARE @driverId INT = ?;
      DECLARE @email NVARCHAR(150) = ?;
      DECLARE @autoFallbackEnabled BIT = ?;

      DECLARE @resultCode INT = 201;
      DECLARE @message NVARCHAR(200) = N'';
      DECLARE @requestId INT;
      DECLARE @driverName NVARCHAR(200);
      DECLARE @tourName NVARCHAR(200);
      DECLARE @available BIT;
      DECLARE @bookingStatus NVARCHAR(30);
      DECLARE @travelDate DATE;

      BEGIN TRY
        BEGIN TRANSACTION;

        SELECT
          @bookingStatus = b.status,
          @travelDate = b.travelDate,
          @tourName = t.name
        FROM Bookings b WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN Tours t
          ON b.tourId = t.id
        WHERE b.id = @bookingId
          AND LOWER(b.email) = @email;

        IF @bookingStatus IS NULL
        BEGIN
          SET @resultCode = 404;
          SET @message = N'Booking not found';
        END
        ELSE IF @bookingStatus <> 'Pending'
        BEGIN
          SET @resultCode = 409;
          SET @message = N'Booking is not pending';
        END
        ELSE
        BEGIN

          -- Expire old pending requests
          UPDATE DriverRequests
          SET status = 'Expired'
          WHERE bookingId = @bookingId
            AND status = 'Pending'
            AND createdAt <= DATEADD(
              MINUTE, -10, SYSDATETIME()
            );

          SELECT
            @driverName = name,
            @available = available
          FROM Drivers
          WHERE id = @driverId;

          IF @driverName IS NULL
          BEGIN
            SET @resultCode = 404;
            SET @message = N'Driver not found';
          END
          ELSE IF ISNULL(@available, 0) = 0
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'Driver is inactive or unavailable';
          END
          ELSE IF EXISTS (
            SELECT 1
            FROM DriverRequests dr
            INNER JOIN Bookings b
              ON dr.bookingId = b.id
            WHERE dr.driverId = @driverId
              AND dr.status = 'Accepted'
              AND b.travelDate = @travelDate
          )
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'Driver already booked for this date';
          END
          ELSE IF EXISTS (
            SELECT 1
            FROM DriverRequests
            WHERE bookingId = @bookingId
              AND status IN ('Pending', 'Accepted')
          )
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'This booking already has an active driver request';
          END
          ELSE
          BEGIN

            -- Create new driver request
            INSERT INTO DriverRequests
              (bookingId, driverId, status)
            VALUES
              (@bookingId, @driverId, 'Pending');

            SET @requestId = SCOPE_IDENTITY();

            -- Save customer's automatic fallback permission
            UPDATE Bookings
            SET autoFallbackEnabled = @autoFallbackEnabled
            WHERE id = @bookingId;

            SET @message =
              N'Driver request sent successfully!';

          END
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        @resultCode AS resultCode,
        @message AS message,
        @requestId AS id,
        @bookingId AS bookingId,
        @driverId AS driverId,
        @driverName AS driverName,
        @tourName AS tourName,
        'Pending' AS status,
        @autoFallbackEnabled AS autoFallbackEnabled;
    `;

    sql.query(
      connectionString,
      query,
      [
        bookingIdNumber,
        driverIdNumber,
        req.session.user.email.trim().toLowerCase(),
        autoFallbackEnabled
      ],
      async (error, rows) => {
        if (error) {
          console.error("Driver Request Error:", error);

          return res.status(500).json({
            message: "Failed to create driver request"
          });
        }

        const result = rows[0];

        if (!result) {
          return res.status(500).json({
            message: "No result returned"
          });
        }

        if (result.resultCode !== 201) {
          return res.status(result.resultCode).json({
            message: result.message
          });
        }

        try {
          await recalculateBookingPricing(bookingIdNumber);
        } catch (calcErr) {
          console.error("Driver Request Pricing Calc Error:", calcErr.message);
        }

        res.status(201).json({
          message: result.message,
          request: {
            id: result.id,
            bookingId: result.bookingId,
            driverId: result.driverId,
            driverName: result.driverName,
            tourName: result.tourName,
            status: "Pending",
            autoFallbackEnabled:
              Boolean(result.autoFallbackEnabled)
          }
        });
      }
    );
  }
);





 // 12.2 CREATE TRANSLATOR REQUEST

app.post(
  "/api/translator-requests",
  requireRole("customer"),
  (req, res) => {
    const {
  bookingId,
  translatorId,
  autoFallbackEnabled = false
} = req.body || {};

if (typeof autoFallbackEnabled !== "boolean") {
  return res.status(400).json({
    message: "Invalid automatic fallback choice"
  });
}

    const bookingIdNumber = Number(bookingId);
    const translatorIdNumber = Number(translatorId);

    if (
      !Number.isSafeInteger(bookingIdNumber) ||
      bookingIdNumber < 1 ||
      !Number.isSafeInteger(translatorIdNumber) ||
      translatorIdNumber < 1
    ) {
      return res.status(400).json({
        message: "Invalid booking or translator ID"
      });
    }

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @bookingId INT = ?;
      DECLARE @translatorId INT = ?;
      DECLARE @email NVARCHAR(150) = ?;
      DECLARE @autoFallback BIT = ?;

      DECLARE @resultCode INT = 201;
      DECLARE @message NVARCHAR(200) = N'';
      DECLARE @requestId INT = NULL;

      DECLARE @translatorName NVARCHAR(100);
      DECLARE @languages NVARCHAR(300);
      DECLARE @feePerDay DECIMAL(10,2);
      DECLARE @available BIT;

      DECLARE @bookingStatus NVARCHAR(30);
      DECLARE @travelDate DATE;
      DECLARE @tourName NVARCHAR(200);

      BEGIN TRY
        BEGIN TRANSACTION;

        -- Verify customer owns the booking
        SELECT
          @bookingStatus = b.status,
          @travelDate = b.travelDate,
          @tourName = t.name
        FROM Bookings b WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN Tours t
          ON b.tourId = t.id
        WHERE b.id = @bookingId
          AND LOWER(b.email) = @email;

        IF @bookingStatus IS NULL
        BEGIN
          SET @resultCode = 404;
          SET @message = N'Booking not found';
        END
        ELSE IF @bookingStatus NOT IN ('Pending', 'Confirmed')
        BEGIN
          SET @resultCode = 409;
          SET @message = N'Booking is not active';
        END
        ELSE
        BEGIN

          -- Expire requests older than 10 minutes
          UPDATE TranslatorRequests
          SET
            status = 'Expired',
            respondedAt = SYSDATETIME()
          WHERE bookingId = @bookingId
            AND status = 'Pending'
            AND createdAt <= DATEADD(
              MINUTE, -10, SYSDATETIME()
            );

          -- Get translator details and lock profile
          SELECT
            @translatorName = name,
            @languages = languages,
            @feePerDay = feePerDay,
            @available = available
          FROM Translators WITH (UPDLOCK, HOLDLOCK)
          WHERE id = @translatorId;

          IF @translatorName IS NULL
          BEGIN
            SET @resultCode = 404;
            SET @message = N'Translator not found';
          END
          ELSE IF ISNULL(@available, 0) = 0
          BEGIN
            SET @resultCode = 409;
            SET @message = N'Translator is unavailable';
          END
          ELSE IF EXISTS (
            SELECT 1
            FROM TranslatorRequests tr
            INNER JOIN Bookings b
              ON tr.bookingId = b.id
            WHERE tr.translatorId = @translatorId
              AND tr.status = 'Accepted'
              AND b.status <> 'Cancelled'
              AND b.travelDate = @travelDate
          )
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'Translator already booked for this date';
          END
          ELSE IF EXISTS (
            SELECT 1
            FROM TranslatorRequests
            WHERE bookingId = @bookingId
              AND status IN ('Pending', 'Accepted')
          )
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'Booking already has an active translator request';
          END
          ELSE
          BEGIN

            -- Create translator request
            INSERT INTO TranslatorRequests
  (bookingId, translatorId, status, autoFallbackEnabled)
VALUES
  (@bookingId, @translatorId, 'Pending', @autoFallback);

            SET @requestId =
              CONVERT(INT, SCOPE_IDENTITY());

            SET @message =
              N'Translator request sent successfully!';

          END
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        @resultCode AS resultCode,
        @message AS message,
        @requestId AS id,
        @bookingId AS bookingId,
        @translatorId AS translatorId,
        @translatorName AS translatorName,
        @languages AS languages,
        @feePerDay AS feePerDay,
        @tourName AS tourName;
    `;

    sql.query(
      connectionString,
      query,
      [
        bookingIdNumber,
        translatorIdNumber,
        req.session.user.email.trim().toLowerCase(),
        autoFallbackEnabled ? 1 : 0
      ],
      (error, rows) => {
        if (error) {
          console.error("Translator Request Error:", error);

          return res.status(500).json({
            message: "Failed to create translator request"
          });
        }

        const result = rows?.[0];

        if (!result) {
          return res.status(500).json({
            message: "No result returned"
          });
        }

        if (result.resultCode !== 201) {
          return res.status(result.resultCode).json({
            message: result.message
          });
        }

        return res.status(201).json({
          message: result.message,
          request: {
            id: result.id,
            bookingId: result.bookingId,
            translatorId: result.translatorId,
            translatorName: result.translatorName,
            languages: result.languages,
            feePerDay: result.feePerDay,
            tourName: result.tourName,
            status: "Pending"
          }
        });
      }
    );
  }
);





 // 12.3 GET TRANSLATOR BOOKING REQUESTS
app.get(
  "/api/translator-requests",
  requireRole("translator"),
  (req, res) => {
    const translatorId = Number(req.session.user.translatorId);

    if (!Number.isInteger(translatorId) || translatorId < 1) {
      return res.status(403).json({
        message: "Translator profile not found"
      });
    }

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @translatorId INT = ?;

      BEGIN TRY
        BEGIN TRANSACTION;

        UPDATE tr
        SET
          tr.status = 'Cancelled',
          tr.respondedAt = SYSDATETIME()
        FROM TranslatorRequests tr
        INNER JOIN Bookings b
          ON tr.bookingId = b.id
        WHERE tr.translatorId = @translatorId
          AND tr.status = 'Pending'
          AND b.status = 'Cancelled';

        UPDATE TranslatorRequests
        SET
          status = 'Expired',
          respondedAt = SYSDATETIME()
        WHERE translatorId = @translatorId
          AND status = 'Pending'
          AND createdAt <= DATEADD(MINUTE, -10, SYSDATETIME());

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        tr.id,
        tr.bookingId,
        tr.translatorId,
        tr.status,
        tr.createdAt,
        tr.respondedAt,
        CASE
          WHEN tr.status = 'Pending' THEN
            CASE
              WHEN DATEDIFF(
                SECOND,
                SYSDATETIME(),
                DATEADD(MINUTE, 10, tr.createdAt)
              ) > 0
              THEN DATEDIFF(
                SECOND,
                SYSDATETIME(),
                DATEADD(MINUTE, 10, tr.createdAt)
              )
              ELSE 0
            END
          ELSE 0
        END AS remainingSeconds,
        b.name AS customerName,
        CONVERT(VARCHAR(10), b.travelDate, 23) AS travelDate,
        b.people,
        b.status AS bookingStatus,
        b.pickupLocation,
        b.dropoffLocation,
        b.pickupDistrict,
        b.tripType,
        t.name AS tourName,
        t.location AS tourLocation,
        translator.name AS translatorName,
        translator.languages,
        translator.feePerDay
      FROM TranslatorRequests tr
      INNER JOIN Bookings b
        ON tr.bookingId = b.id
      INNER JOIN Tours t
        ON b.tourId = t.id
      INNER JOIN Translators translator
        ON tr.translatorId = translator.id
      WHERE tr.translatorId = @translatorId
      ORDER BY tr.createdAt DESC, tr.id DESC;
    `;

    sql.query(connectionString, query, [translatorId], (error, rows) => {
      if (error) {
        console.error("Get Translator Requests Error:", error);

        return res.status(500).json({
          message: "Failed to load translator requests"
        });
      }

      const items = (rows || []).map((row) => {
        const { actualTourLocation, actualDropoffLocation } =
          parseBookingLocations(
            row.tourLocation,
            row.pickupLocation,
            row.dropoffLocation
          );
        const fee = Number(row.feePerDay || 0);
        const advance10 = Math.round(fee * 0.1 * 100) / 100;
        const balance90 = Math.round((fee - advance10) * 100) / 100;

        return {
          ...row,
          destination: actualTourLocation || row.tourLocation || row.tourName,
          dropoffLocation: actualDropoffLocation,
          advance10,
          balance90
        };
      });

      res.json({
        message: "Translator requests loaded",
        requests: items
      });
    });
  }
);



 // 12.4 TRANSLATOR ACCEPT / REJECT REQUEST

app.patch(
  "/api/translator-requests/:id",
  requireRole("translator"),
  (req, res) => {
    const requestId = Number(req.params.id);
    const translatorId = Number(
      req.session.user.translatorId
    );

    const status =
      typeof req.body?.status === "string"
        ? req.body.status.trim().toLowerCase()
        : "";

    if (
      !Number.isSafeInteger(requestId) ||
      requestId < 1 ||
      !Number.isSafeInteger(translatorId) ||
      translatorId < 1
    ) {
      return res.status(400).json({
        message: "Invalid request or translator ID"
      });
    }

    if (!["accepted", "rejected"].includes(status)) {
      return res.status(400).json({
        message: "Status must be Accepted or Rejected"
      });
    }

    const newStatus =
      status === "accepted" ? "Accepted" : "Rejected";

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @requestId INT = ?;
      DECLARE @translatorId INT = ?;
      DECLARE @newStatus NVARCHAR(20) = ?;

      DECLARE @resultCode INT = 200;
      DECLARE @message NVARCHAR(200) = N'';

      DECLARE @bookingId INT;
      DECLARE @currentStatus NVARCHAR(20);
      DECLARE @createdAt DATETIME2;

      DECLARE @bookingStatus NVARCHAR(30);
      DECLARE @travelDate DATE;
      DECLARE @available BIT;

      BEGIN TRY
        BEGIN TRANSACTION;

        -- Lock translator to prevent simultaneous acceptance
        SELECT @available = available
        FROM Translators WITH (UPDLOCK, HOLDLOCK)
        WHERE id = @translatorId;

        IF @available IS NULL
        BEGIN
          SET @resultCode = 403;
          SET @message = N'Translator profile not found';
        END
        ELSE
        BEGIN

          -- Find request belonging to logged-in translator
          SELECT
            @bookingId = bookingId,
            @currentStatus = status,
            @createdAt = createdAt
          FROM TranslatorRequests WITH (UPDLOCK, HOLDLOCK)
          WHERE id = @requestId
            AND translatorId = @translatorId;

          IF @bookingId IS NULL
          BEGIN
            SET @resultCode = 404;
            SET @message = N'Request not found';
          END
          ELSE
          BEGIN

            SELECT
              @bookingStatus = status,
              @travelDate = travelDate
            FROM Bookings WITH (UPDLOCK, HOLDLOCK)
            WHERE id = @bookingId;

            IF @bookingStatus = 'Cancelled'
               AND @currentStatus = 'Pending'
            BEGIN
              UPDATE TranslatorRequests
              SET
                status = 'Cancelled',
                respondedAt = SYSDATETIME()
              WHERE id = @requestId;

              SET @currentStatus = 'Cancelled';
              SET @resultCode = 409;
              SET @message = N'Booking was cancelled';
            END
            ELSE IF @currentStatus <> 'Pending'
            BEGIN
              SET @resultCode = 409;
              SET @message = N'Request is not pending';
            END
            ELSE IF @createdAt <= DATEADD(
              MINUTE, -10, SYSDATETIME()
            )
            BEGIN
              UPDATE TranslatorRequests
              SET
                status = 'Expired',
                respondedAt = SYSDATETIME()
              WHERE id = @requestId;

              SET @currentStatus = 'Expired';
              SET @resultCode = 409;
              SET @message = N'Request has expired';
            END
            ELSE IF @bookingStatus NOT IN (
              'Pending', 'Confirmed'
            )
            BEGIN
              SET @resultCode = 409;
              SET @message = N'Booking is not active';
            END
            ELSE IF @newStatus = 'Accepted'
              AND @available = 0
            BEGIN
              SET @resultCode = 409;
              SET @message = N'Translator is unavailable';
            END
            ELSE IF @newStatus = 'Accepted'
              AND EXISTS (
                SELECT 1
                FROM TranslatorRequests tr
                INNER JOIN Bookings b
                  ON tr.bookingId = b.id
                WHERE tr.translatorId = @translatorId
                  AND tr.id <> @requestId
                  AND tr.status = 'Accepted'
                  AND b.status <> 'Cancelled'
                  AND b.travelDate = @travelDate
              )
            BEGIN
              SET @resultCode = 409;
              SET @message =
                N'Already booked for this date';
            END
            ELSE
            BEGIN

              UPDATE TranslatorRequests
              SET
                status = @newStatus,
                respondedAt = SYSDATETIME()
              WHERE id = @requestId
                AND status = 'Pending';

              SET @currentStatus = @newStatus;

              IF @newStatus = 'Accepted'
                SET @message =
                  N'Translator request accepted successfully!';
              ELSE
                SET @message =
                  N'Translator request rejected successfully!';

            END
          END
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        @resultCode AS resultCode,
        @message AS message,
        @requestId AS id,
        @bookingId AS bookingId,
        @translatorId AS translatorId,
        @currentStatus AS status;
    `;

    sql.query(
      connectionString,
      query,
      [requestId, translatorId, newStatus],
      async (error, rows) => {
        if (error) {
          console.error(
            "Translator Response Error:",
            error
          );

          return res.status(500).json({
            message: "Failed to update translator request"
          });
        }

        const result = rows?.[0];

        if (!result) {
          return res.status(500).json({
            message: "No result returned"
          });
        }

        if (result.resultCode !== 200) {
          return res.status(result.resultCode).json({
            message: result.message
          });
        }

        if (result.status === "Accepted" && result.bookingId) {
          try {
            await recalculateBookingPricing(result.bookingId);
          } catch (calcErr) {
            console.error("Translator Pricing Update Error:", calcErr.message);
          }
        }

        return res.json({
          message: result.message,
          request: {
            id: result.id,
            bookingId: result.bookingId,
            translatorId: result.translatorId,
            status: result.status
          }
        });
      }
    );
  }
);



 // 12.5 CUSTOMER - VIEW TRANSLATOR REQUEST STATUS

app.get(
  "/api/customer/translator-requests",
  requireRole("customer"),
  (req, res) => {
    const email = String(
      req.session.user.email || ""
    ).trim().toLowerCase();

    if (!email) {
      return res.status(400).json({
        message: "Customer email not found"
      });
    }

    const query = `
      SET NOCOUNT ON;

      DECLARE @email NVARCHAR(255) = ?;

      -- Cancel requests if booking is cancelled
      UPDATE tr
      SET
        tr.status = 'Cancelled',
        tr.respondedAt = SYSDATETIME()
      FROM TranslatorRequests tr
      INNER JOIN Bookings b
        ON tr.bookingId = b.id
      WHERE LOWER(b.email) = @email
        AND b.status = 'Cancelled'
        AND tr.status IN ('Pending', 'Accepted');

      -- Expire requests after 10 minutes
      UPDATE tr
      SET
        tr.status = 'Expired',
        tr.respondedAt = SYSDATETIME()
      FROM TranslatorRequests tr
      INNER JOIN Bookings b
        ON tr.bookingId = b.id
      WHERE LOWER(b.email) = @email
        AND tr.status = 'Pending'
        AND tr.createdAt <= DATEADD(
          MINUTE, -10, SYSDATETIME()
        );

      -- Get customer translator requests
      SELECT
        tr.id,
        tr.bookingId,
        tr.translatorId,
        tr.status,
        tr.createdAt,
        tr.respondedAt,

        t.name AS tourName,

        translator.name AS translatorName,
        translator.languages,
        translator.feePerDay,

        b.travelDate,
        b.status AS bookingStatus,

        CASE
          WHEN tr.status = 'Pending' THEN
            CASE
              WHEN DATEDIFF(
                SECOND,
                SYSDATETIME(),
                DATEADD(MINUTE, 10, tr.createdAt)
              ) > 0
              THEN DATEDIFF(
                SECOND,
                SYSDATETIME(),
                DATEADD(MINUTE, 10, tr.createdAt)
              )
              ELSE 0
            END
          ELSE 0
        END AS remainingSeconds

      FROM TranslatorRequests tr

      INNER JOIN Bookings b
        ON tr.bookingId = b.id

      INNER JOIN Tours t
        ON b.tourId = t.id

      INNER JOIN Translators translator
        ON tr.translatorId = translator.id

      WHERE LOWER(b.email) = @email

      ORDER BY tr.id DESC;
    `;

    sql.query(
      connectionString,
      query,
      [email],
      (error, rows) => {
        if (error) {
          console.error(
            "Customer Translator Requests Error:",
            error
          );

          return res.status(500).json({
            message:
              "Failed to load translator requests"
          });
        }

        res.json({
          message: "Translator requests loaded",
          requests: rows || []
        });
      }
    );
  }
);




// 13. GET DRIVER REQUESTS
app.get(
  "/api/driver-requests",
  requireLogin,
  (req, res) => {
    const user = req.session.user;
    const role = String(user.role).toLowerCase();

    if (role !== "customer" && role !== "driver") {
      return res.status(403).json({
        message: "Access denied"
      });
    }

    let condition;
    let values;

    if (role === "customer") {
      condition = "LOWER(b.email) = ?";
      values = [user.email.trim().toLowerCase()];
    } else {
      const driverId = getDriverId(req);

      if (!driverId) {
        return res.status(403).json({
          message: "Driver profile not linked"
        });
      }

      condition = "dr.driverId = ?";
      values = [driverId];
    }

    const query = `
      SELECT
        dr.id,
        dr.bookingId,
        dr.driverId,
        d.name AS driverName,
        d.location AS driverLocation,
        t.name AS tourName,
        t.location AS tourLocation,
        b.name AS customerName,
        CONVERT(VARCHAR(10), b.travelDate, 23) AS travelDate,
        b.people AS people,
        b.status AS bookingStatus,
        b.pickupLocation,
        b.dropoffLocation,
        b.tripType,
        b.pickupDistrict,
        CAST(0 AS DECIMAL(10,2)) AS basePrice,
        b.travelCharge,
        b.totalPrice,
        b.driverPickupKm,
        b.outboundKm,
        b.returnKm,
        b.extraPickupKm,
        b.driverReturnKm,
        dr.status,
        CONVERT(VARCHAR(33), dr.createdAt, 126) AS createdAt,
        CASE
          WHEN DATEADD(MINUTE, 10, dr.createdAt) <= SYSDATETIME()
            THEN 0
          ELSE DATEDIFF(
            SECOND,
            SYSDATETIME(),
            DATEADD(MINUTE, 10, dr.createdAt)
          )
        END AS remainingSeconds
      FROM DriverRequests dr
      INNER JOIN Bookings b
        ON dr.bookingId = b.id
      INNER JOIN Tours t
        ON b.tourId = t.id
      INNER JOIN Drivers d
        ON dr.driverId = d.id
      WHERE ${condition}
      ORDER BY dr.id DESC
    `;

    sql.query(connectionString, query, values, (error, rows) => {
      if (error) {
        console.error("Requests Error:", error);

        return res.status(500).json({
          message: "Failed to load driver requests"
        });
      }

      const items = (rows || []).map((row) => {
        const { actualTourLocation, actualDropoffLocation } =
          parseBookingLocations(
            row.tourLocation,
            row.pickupLocation,
            row.dropoffLocation
          );

        const isOneWay =
          String(row.tripType || "round-trip").trim().toLowerCase() ===
          "one-way";
        const pKm = Number(row.driverPickupKm || 0);
        const oKm = Number(row.outboundKm || 0);
        const rKm = isOneWay ? 0 : Number(row.returnKm || 0);
        const dRetKm = isOneWay ? Number(row.driverReturnKm || 0) : 0;

        const driverEarning =
          Math.round(
            (pKm * RATES.driverPickup +
              oKm * RATES.customerGoing +
              rKm * RATES.customerReturn +
              dRetKm * RATES.driverReturn) *
              100
          ) / 100;

        const driverAdvance10 = Math.round(driverEarning * 0.1 * 100) / 100;
        const driverBalance90 =
          Math.round((driverEarning - driverAdvance10) * 100) / 100;

        return {
          ...row,
          basePrice: 0,
          destination: actualTourLocation || row.tourLocation || row.tourName,
          dropoffLocation: actualDropoffLocation,
          driverEarning,
          driverAdvance10,
          driverBalance90
        };
      });

      res.json(items);
    });
  }
);






// 14. ACCEPT / REJECT DRIVER REQUEST




app.patch(
  "/api/driver-requests/:id",
  requireRole("driver"),
  (req, res) => {
    const requestId = Number(req.params.id);
    const { status } = req.body;
    const driverId = getDriverId(req);

    if (!driverId) {
      return res.status(403).json({
        message: "Driver profile not linked"
      });
    }

    if (!Number.isInteger(requestId) || requestId < 1) {
      return res.status(400).json({
        message: "Invalid request ID"
      });
    }

    if (status !== "Accepted" && status !== "Rejected") {
      return res.status(400).json({
        message: "Invalid status"
      });
    }

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @requestId INT = ?;
      DECLARE @newStatus NVARCHAR(20) = ?;
      DECLARE @sessionDriverId INT = ?;

      DECLARE @resultCode INT = 200;
      DECLARE @message NVARCHAR(200) = N'';

      DECLARE @currentStatus NVARCHAR(20);
      DECLARE @bookingId INT;
      DECLARE @driverId INT;
      DECLARE @driverAvailable BIT;
      DECLARE @travelDate DATE;
      DECLARE @bookingStatus NVARCHAR(30);

      BEGIN TRY
        BEGIN TRANSACTION;

        -- Serialize acceptance attempts for this driver
        SELECT @driverAvailable = available
        FROM Drivers WITH (UPDLOCK, HOLDLOCK)
        WHERE id = @sessionDriverId;



-- Expire this request if 10 minutes have passed
UPDATE DriverRequests
SET status = 'Expired'
WHERE id = @requestId
  AND driverId = @sessionDriverId
  AND status = 'Pending'
  AND createdAt <= DATEADD(
    MINUTE, -10, SYSDATETIME()
  );


        SELECT
          @currentStatus = status,
          @bookingId = bookingId,
          @driverId = driverId
        FROM DriverRequests WITH (UPDLOCK, HOLDLOCK)
        WHERE id = @requestId
          AND driverId = @sessionDriverId;

        IF @bookingId IS NULL
        BEGIN
          SET @resultCode = 404;
          SET @message = N'Driver request not found';
        END
        
ELSE IF @currentStatus = 'Expired'
BEGIN
    SET @resultCode = 409;
    SET @message = N'Driver request has expired';
END
ELSE IF @currentStatus <> 'Pending'
BEGIN
    SET @resultCode = 400;
    SET @message = N'Request already processed';
END

        ELSE IF @newStatus = 'Rejected'
        BEGIN
          UPDATE DriverRequests
          SET status = 'Rejected'
          WHERE id = @requestId;

          SET @message =
            N'Driver request rejected successfully!';
        END
        ELSE
        BEGIN
          SELECT
            @travelDate = travelDate,
            @bookingStatus = status
          FROM Bookings WITH (UPDLOCK, HOLDLOCK)
          WHERE id = @bookingId;

          IF @travelDate IS NULL
          BEGIN
            SET @resultCode = 404;
            SET @message = N'Booking not found';
          END
          ELSE IF @bookingStatus <> 'Pending'
          BEGIN
            SET @resultCode = 409;
            SET @message = N'Booking is no longer pending';
          END
          ELSE IF ISNULL(@driverAvailable, 0) = 0
          BEGIN
            SET @resultCode = 409;
            SET @message = N'Driver is inactive or unavailable';
          END
          ELSE IF EXISTS (
            SELECT 1
            FROM DriverRequests
            WHERE bookingId = @bookingId
              AND id <> @requestId
              AND status = 'Accepted'
          )
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'Another driver already accepted this booking';
          END
          ELSE IF EXISTS (
            SELECT 1
            FROM DriverRequests dr
            INNER JOIN Bookings b
              ON dr.bookingId = b.id
            WHERE dr.driverId = @driverId
              AND dr.status = 'Accepted'
              AND b.travelDate = @travelDate
              AND dr.id <> @requestId
          )
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'Driver already booked for this date';
          END
          ELSE
          BEGIN
            UPDATE DriverRequests
            SET status = 'Accepted'
            WHERE id = @requestId;

            -- Booking stays Pending until customer pays 10% advance
            SET @message =
              N'Driver request accepted! Awaiting customer 10% advance payment to confirm booking.';
          END
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        @resultCode AS resultCode,
        @message AS message,
        dr.id,
        dr.bookingId,
        dr.driverId,
        d.name AS driverName,
        t.name AS tourName,
        dr.status
      FROM (SELECT 1 AS dummy) x
      LEFT JOIN DriverRequests dr
        ON dr.id = @requestId
      LEFT JOIN Drivers d
        ON dr.driverId = d.id
      LEFT JOIN Bookings b
        ON dr.bookingId = b.id
      LEFT JOIN Tours t
        ON b.tourId = t.id;
    `;

    sql.query(
      connectionString,
      query,
      [requestId, status, driverId],
      (error, rows) => {
        if (error) {
          console.error("Update Request Error:", error);

          return res.status(500).json({
            message: "Failed to update driver request"
          });
        }

        const result = rows[0];

        if (!result) {
          return res.status(500).json({
            message: "No result returned"
          });
        }

        if (result.resultCode !== 200) {
          return res.status(result.resultCode).json({
            message: result.message
          });
        }

        res.json({
          message: result.message,
          request: {
            id: result.id,
            bookingId: result.bookingId,
            driverId: result.driverId,
            driverName: result.driverName,
            tourName: result.tourName,
            status: result.status
          }
        });
      }
    );
  }
);





app.get("/api/driver-profile", (req, res) => {
  const user = req.session?.user;

  if (!user) {
    return res.status(401).json({
      message: "Please login first"
    });
  }

  if (String(user.role).toLowerCase() !== "driver") {
    return res.status(403).json({
      message: "Only drivers can access this profile"
    });
  }

  const driverId = Number(user.driverId);

  if (!Number.isInteger(driverId) || driverId < 1) {
    return res.status(404).json({
      message: "Driver profile not linked"
    });
  }

  const query = `
    SELECT
      id,
      name,
      vehicle,
      location,
      available
    FROM Drivers
    WHERE id = ?
  `;

  sql.query(
    connectionString,
    query,
    [driverId],
    (error, rows) => {
      if (error) {
        console.error("Driver Profile Error:", error);

        return res.status(500).json({
          message: "Failed to load driver profile"
        });
      }

      if (rows.length === 0) {
        return res.status(404).json({
          message: "Driver profile not found"
        });
      }

      res.json({
        ...rows[0],
        available: Boolean(rows[0].available)
      });
    }
  );
});



 // UPDATE DRIVER PROFILE
app.patch("/api/driver-profile", requireRole("driver"), (req, res) => {
  const user = req.session.user;
  const driverId = Number(user.driverId);
  const userId = Number(user.id);

  if (
    !Number.isSafeInteger(driverId) ||
    driverId < 1 ||
    !Number.isSafeInteger(userId) ||
    userId < 1
  ) {
    return res.status(404).json({
      message: "Driver profile not linked"
    });
  }

  const { name, vehicle, location, available } = req.body || {};

  if (
    typeof name !== "string" ||
    typeof vehicle !== "string" ||
    typeof location !== "string" ||
    typeof available !== "boolean"
  ) {
    return res.status(400).json({
      message: "Invalid profile details"
    });
  }

  const cleanName = name.trim();
  const cleanVehicle = vehicle.trim();
  const cleanLocation = location.trim();

  if (
    !cleanName ||
    !cleanVehicle ||
    !cleanLocation ||
    cleanName.length > 100 ||
    cleanVehicle.length > 100 ||
    cleanLocation.length > 100
  ) {
    return res.status(400).json({
      message: "Please enter valid profile details (maximum 100 characters each)"
    });
  }

  const query = `
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @driverId INT = ?;
    DECLARE @userId INT = ?;
    DECLARE @name NVARCHAR(100) = ?;
    DECLARE @vehicle NVARCHAR(100) = ?;
    DECLARE @location NVARCHAR(100) = ?;
    DECLARE @available BIT = ?;

    BEGIN TRY
      BEGIN TRANSACTION;

      IF NOT EXISTS (
        SELECT 1
        FROM Drivers WITH (UPDLOCK, HOLDLOCK)
        WHERE id = @driverId
      )
      BEGIN
        THROW 50001, 'Driver profile not found', 1;
      END;

      UPDATE Drivers
      SET
        name = @name,
        vehicle = @vehicle,
        location = @location,
        available = @available
      WHERE id = @driverId;

      -- Keep the login account name synchronized
      UPDATE Users
      SET name = @name
      WHERE id = @userId
        AND driverId = @driverId;

      IF @@ROWCOUNT <> 1
      BEGIN
        THROW 50002, 'Linked user account not found', 1;
      END;

      COMMIT TRANSACTION;

      SELECT
        id,
        name,
        vehicle,
        location,
        available
      FROM Drivers
      WHERE id = @driverId;

    END TRY
    BEGIN CATCH
      IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

      THROW;
    END CATCH;
  `;

  sql.query(
    connectionString,
    query,
    [
      driverId,
      userId,
      cleanName,
      cleanVehicle,
      cleanLocation,
      available ? 1 : 0
    ],
    (error, rows) => {
      if (error) {
        console.error("Update Driver Profile Error:", error);

        return res.status(500).json({
          message: "Failed to update driver profile"
        });
      }

      const driver = rows?.[0];

      if (!driver) {
        return res.status(500).json({
          message: "Updated profile could not be loaded"
        });
      }

      // Update the current login session
      req.session.user.name = driver.name;

      req.session.save((saveError) => {
        if (saveError) {
          console.error("Session Save Error:", saveError);

          return res.status(500).json({
            message: "Profile saved, but session refresh failed. Please log in again."
          });
        }

        return res.json({
          message: "Driver profile updated successfully",
          driver: {
            ...driver,
            available: Boolean(driver.available)
          }
        });
      });
    }
  );
});





// 15.1 CANCEL CUSTOMER BOOKING

app.patch(
  "/api/bookings/:id/cancel",
  requireRole("customer"),
  (req, res) => {
    const bookingId = Number(req.params.id);
    const email = req.session.user.email.trim().toLowerCase();

    if (!Number.isInteger(bookingId) || bookingId < 1) {
      return res.status(400).json({
        message: "Invalid booking ID"
      });
    }

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @bookingId INT = ?;
      DECLARE @email NVARCHAR(150) = ?;

      DECLARE @currentStatus NVARCHAR(30);
      DECLARE @resultCode INT = 200;
      DECLARE @message NVARCHAR(200) = N'';

      BEGIN TRY
        BEGIN TRANSACTION;

        SELECT @currentStatus = status
        FROM Bookings WITH (UPDLOCK, HOLDLOCK)
        WHERE id = @bookingId
          AND LOWER(email) = @email;

        IF @currentStatus IS NULL
        BEGIN
          SET @resultCode = 404;
          SET @message = N'Booking not found';
        END
        ELSE IF @currentStatus = 'Cancelled'
        BEGIN
          SET @resultCode = 409;
          SET @message = N'Booking already cancelled';
        END
        ELSE IF @currentStatus NOT IN ('Pending', 'Confirmed')
        BEGIN
          SET @resultCode = 409;
          SET @message = N'This booking cannot be cancelled';
        END
        ELSE
        BEGIN
          UPDATE Bookings
          SET status = 'Cancelled'
          WHERE id = @bookingId;

          UPDATE DriverRequests
          SET status = 'Cancelled'
          WHERE bookingId = @bookingId
            AND status IN ('Pending', 'Accepted');

          SET @message = N'Booking cancelled successfully!';
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        @resultCode AS resultCode,
        @message AS message,
        @bookingId AS bookingId,
        CASE
          WHEN @resultCode = 200 THEN 'Cancelled'
          ELSE @currentStatus
        END AS status;
    `;

    sql.query(
      connectionString,
      query,
      [bookingId, email],
      (error, rows) => {
        if (error) {
          console.error("Cancellation Error:", error);

          return res.status(500).json({
            message: "Failed to cancel booking"
          });
        }

        const result = rows[0];

        if (result.resultCode !== 200) {
          return res.status(result.resultCode).json({
            message: result.message
          });
        }

        res.json({
          message: result.message,
          booking: {
            id: result.bookingId,
            status: result.status
          }
        });
      }
    );
  }
);


//15.2 translator profile management


 // GET TRANSLATOR PROFILE
 

app.get(
  "/api/translator-profile",
  requireRole("translator"),
  (req, res) => {
    const translatorId = Number(
      req.session.user.translatorId
    );

    if (
      !Number.isSafeInteger(translatorId) ||
      translatorId < 1
    ) {
      return res.status(404).json({
        message: "Translator profile not linked"
      });
    }

    const query = `
      SELECT
        id,
        name,
        languages,
        feePerDay,
        available
      FROM Translators
      WHERE id = ?
    `;

    sql.query(
      connectionString,
      query,
      [translatorId],
      (error, rows) => {
        if (error) {
          console.error("Translator Profile Error:", error);

          return res.status(500).json({
            message: "Failed to load translator profile"
          });
        }

        if (!rows || rows.length === 0) {
          return res.status(404).json({
            message: "Translator profile not found"
          });
        }

        res.json({
          ...rows[0],
          available: Boolean(rows[0].available)
        });
      }
    );
  }
);



// UPDATE TRANSLATOR PROFILE


app.patch(
  "/api/translator-profile",
  requireRole("translator"),
  (req, res) => {
    const translatorId = Number(
      req.session.user.translatorId
    );

    const userId = Number(req.session.user.id);

    if (
      !Number.isSafeInteger(translatorId) ||
      translatorId < 1 ||
      !Number.isSafeInteger(userId) ||
      userId < 1
    ) {
      return res.status(404).json({
        message: "Translator profile not linked"
      });
    }

    const {
      name,
      languages,
      feePerDay,
      available
    } = req.body || {};

    if (
      typeof name !== "string" ||
      typeof languages !== "string" ||
      typeof available !== "boolean"
    ) {
      return res.status(400).json({
        message: "Invalid profile details"
      });
    }

    const cleanName = name.trim();
    const cleanLanguages = languages.trim();
    const feeText = String(feePerDay ?? "").trim();

    if (
      !cleanName ||
      cleanName.length > 100 ||
      !cleanLanguages ||
      cleanLanguages.length > 300
    ) {
      return res.status(400).json({
        message: "Invalid name or languages"
      });
    }

    if (!/^\d+(?:\.\d{1,2})?$/.test(feeText)) {
      return res.status(400).json({
        message: "Enter a valid daily fee"
      });
    }

    const cleanFee = Number(feeText);

    if (
      !Number.isFinite(cleanFee) ||
      cleanFee > 99999999.99
    ) {
      return res.status(400).json({
        message: "Invalid daily fee"
      });
    }

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @translatorId INT = ?;
      DECLARE @userId INT = ?;
      DECLARE @name NVARCHAR(100) = ?;
      DECLARE @languages NVARCHAR(300) = ?;
      DECLARE @fee DECIMAL(10,2) = ?;
      DECLARE @available BIT = ?;

      BEGIN TRY
        BEGIN TRANSACTION;

        IF NOT EXISTS (
          SELECT 1
          FROM Translators WITH (UPDLOCK, HOLDLOCK)
          WHERE id = @translatorId
        )
        BEGIN
          THROW 50001, 'Translator profile not found', 1;
        END;

        UPDATE Translators
        SET
          name = @name,
          languages = @languages,
          feePerDay = @fee,
          available = @available
        WHERE id = @translatorId;

        -- Keep account name synchronized
        UPDATE Users
        SET name = @name
        WHERE id = @userId
          AND translatorId = @translatorId;

        IF @@ROWCOUNT <> 1
        BEGIN
          THROW 50002, 'Linked user account not found', 1;
        END;

        COMMIT TRANSACTION;

        SELECT
          id,
          name,
          languages,
          feePerDay,
          available
        FROM Translators
        WHERE id = @translatorId;

      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;
    `;

    sql.query(
      connectionString,
      query,
      [
        translatorId,
        userId,
        cleanName,
        cleanLanguages,
        cleanFee,
        available ? 1 : 0
      ],
      (error, rows) => {
        if (error) {
          console.error(
            "Update Translator Profile Error:",
            error
          );

          return res.status(500).json({
            message: "Failed to update translator profile"
          });
        }

        const translator = rows?.[0];

        if (!translator) {
          return res.status(500).json({
            message: "Updated profile could not be loaded"
          });
        }

        req.session.user.name = translator.name;

        req.session.save((saveError) => {
          if (saveError) {
            console.error(
              "Session Save Error:",
              saveError
            );

            return res.status(500).json({
              message:
                "Profile saved, but session refresh failed. Please log in again."
            });
          }

          return res.json({
            message: "Translator profile updated successfully",
            translator: {
              ...translator,
              available: Boolean(translator.available)
            }
          });
        });
      }
    );
  }
);







  //15.3 RATINGS & REVIEWS SYSTEM


// Current date in Sri Lanka (YYYY-MM-DD)
function getSriLankaDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

// Customer submits a driver or translator review
app.post(
  "/api/reviews",
  requireRole("customer"),
  (req, res) => {
    const {
      bookingId,
      reviewerType,
      rating,
      comment = ""
    } = req.body || {};

    const id = Number(bookingId);
    const stars = Number(rating);

    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        message: "Invalid booking ID"
      });
    }

    if (!["Driver", "Translator"].includes(reviewerType)) {
      return res.status(400).json({
        message: "Invalid review type"
      });
    }

    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      return res.status(400).json({
        message: "Rating must be between 1 and 5"
      });
    }

    if (typeof comment !== "string" || comment.length > 1000) {
      return res.status(400).json({
        message: "Comment must not exceed 1000 characters"
      });
    }

    const email = req.session.user.email.trim().toLowerCase();
    const today = getSriLankaDate();

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @bookingId INT = ?;
      DECLARE @email NVARCHAR(150) = ?;
      DECLARE @type VARCHAR(20) = ?;
      DECLARE @rating INT = ?;
      DECLARE @comment NVARCHAR(1000) = ?;
      DECLARE @today DATE = ?;

      DECLARE @resultCode INT = 201;
      DECLARE @message NVARCHAR(200) = N'';
      DECLARE @reviewId INT = NULL;
      DECLARE @personId INT = NULL;

      BEGIN TRY
        BEGIN TRANSACTION;

        -- Verify booking belongs to customer
        -- and travel date has ended
        IF NOT EXISTS (
          SELECT 1
          FROM Bookings WITH (UPDLOCK, HOLDLOCK)
          WHERE id = @bookingId
            AND LOWER(email) = @email
            AND status <> 'Cancelled'
            AND travelDate < @today
        )
        BEGIN
          SET @resultCode = 403;
          SET @message =
            N'Booking is not eligible for a review';
        END
        ELSE IF EXISTS (
          SELECT 1
          FROM TourReviews WITH (UPDLOCK, HOLDLOCK)
          WHERE bookingId = @bookingId
            AND reviewerType = @type
        )
        BEGIN
          SET @resultCode = 409;
          SET @message =
            N'You have already reviewed this service';
        END
        ELSE
        BEGIN

          IF @type = 'Driver'
          BEGIN
            SELECT TOP (1)
              @personId = dr.driverId
            FROM DriverRequests dr
            WHERE dr.bookingId = @bookingId
              AND dr.status = 'Accepted'
            ORDER BY dr.id DESC;
          END
          ELSE
          BEGIN
            SELECT TOP (1)
              @personId = tr.translatorId
            FROM TranslatorRequests tr
            WHERE tr.bookingId = @bookingId
              AND tr.status = 'Accepted'
            ORDER BY tr.id DESC;
          END

          IF @personId IS NULL
          BEGIN
            SET @resultCode = 409;
            SET @message =
              N'No accepted service provider found';
          END
          ELSE
          BEGIN
            INSERT INTO TourReviews (
              bookingId,
              reviewerType,
              driverId,
              translatorId,
              rating,
              comment
            )
            VALUES (
              @bookingId,
              @type,
              CASE WHEN @type = 'Driver'
                   THEN @personId ELSE NULL END,
              CASE WHEN @type = 'Translator'
                   THEN @personId ELSE NULL END,
              @rating,
              @comment
            );

            SET @reviewId =
              CONVERT(INT, SCOPE_IDENTITY());

            SET @message =
              N'Review submitted successfully!';
          END
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT
        @resultCode AS resultCode,
        @message AS message,
        @reviewId AS reviewId;
    `;

    sql.query(
      connectionString,
      query,
      [
        id,
        email,
        reviewerType,
        stars,
        comment.trim(),
        today
      ],
      (error, rows) => {
        if (error) {
          console.error("Review Submit Error:", error);

          if (/2601|2627|duplicate|UNIQUE/i.test(
            error.message || ""
          )) {
            return res.status(409).json({
              message: "Review already submitted"
            });
          }

          return res.status(500).json({
            message: "Failed to submit review"
          });
        }

        const result = rows?.[0];

        if (!result) {
          return res.status(500).json({
            message: "No review result returned"
          });
        }

        if (result.resultCode !== 201) {
          return res.status(result.resultCode).json({
            message: result.message
          });
        }

        return res.status(201).json({
          message: result.message,
          reviewId: result.reviewId
        });
      }
    );
  }
);






app.get(
  "/api/my-review-eligibility",
  requireRole("customer"),
  (req, res) => {
    const email = req.session.user.email.trim().toLowerCase();

    const query = `
      SELECT
        b.id AS bookingId,
        CONVERT(VARCHAR(10), b.travelDate, 23) AS travelDate,
        b.status,

        CASE WHEN EXISTS (
          SELECT 1
          FROM DriverRequests dr
          WHERE dr.bookingId = b.id
            AND dr.status = 'Accepted'
        ) THEN 1 ELSE 0 END AS hasAcceptedDriver,

        CASE WHEN EXISTS (
          SELECT 1
          FROM TranslatorRequests tr
          WHERE tr.bookingId = b.id
            AND tr.status = 'Accepted'
        ) THEN 1 ELSE 0 END AS hasAcceptedTranslator,

        CASE WHEN EXISTS (
          SELECT 1
          FROM TourReviews r
          WHERE r.bookingId = b.id
            AND r.reviewerType = 'Driver'
        ) THEN 1 ELSE 0 END AS driverReviewed,

        CASE WHEN EXISTS (
          SELECT 1
          FROM TourReviews r
          WHERE r.bookingId = b.id
            AND r.reviewerType = 'Translator'
        ) THEN 1 ELSE 0 END AS translatorReviewed

      FROM Bookings b
      WHERE LOWER(b.email) = ?
      ORDER BY b.id DESC
    `;

    sql.query(
      connectionString,
      query,
      [email],
      (error, rows) => {
        if (error) {
          console.error("Review Eligibility Error:", error);

          return res.status(500).json({
            message: "Failed to load review eligibility"
          });
        }

        const today = getSriLankaDate();

        const eligibility = (rows || []).map((item) => {
          const completedDate = item.travelDate < today;
          const activeBooking = item.status !== "Cancelled";

          const driverReviewed = Boolean(item.driverReviewed);
          const translatorReviewed = Boolean(item.translatorReviewed);

          return {
            bookingId: item.bookingId,

            canReviewDriver:
              completedDate &&
              activeBooking &&
              Boolean(item.hasAcceptedDriver) &&
              !driverReviewed,

            canReviewTranslator:
              completedDate &&
              activeBooking &&
              Boolean(item.hasAcceptedTranslator) &&
              !translatorReviewed,

            driverReviewed,
            translatorReviewed
          };
        });

        return res.json(eligibility);
      }
    );
  }
);




app.get("/api/reviews/:type/:id", (req, res) => {
  const type = req.params.type.toLowerCase();
  const personId = Number(req.params.id);

  if (!["driver", "translator"].includes(type)) {
    return res.status(400).json({
      message: "Invalid review type"
    });
  }

  if (!Number.isInteger(personId) || personId <= 0) {
    return res.status(400).json({
      message: "Invalid person ID"
    });
  }

  const column = type === "driver" ? "driverId" : "translatorId";
  const reviewerType = type === "driver" ? "Driver" : "Translator";

  const query = `
    SELECT
      id,
      bookingId,
      rating,
      comment,
      createdAt
    FROM TourReviews
    WHERE reviewerType = ?
      AND ${column} = ?
    ORDER BY createdAt DESC, id DESC
  `;

  sql.query(
    connectionString,
    query,
    [reviewerType, personId],
    (error, rows) => {
      if (error) {
        console.error("Load reviews error:", error);
        return res.status(500).json({
          message: "Failed to load reviews"
        });
      }

      const reviews = rows || [];

      const totalReviews = reviews.length;

      const averageRating = totalReviews
        ? Number(
            (
              reviews.reduce(
                (sum, review) => sum + Number(review.rating),
                0
              ) / totalReviews
            ).toFixed(1)
          )
        : 0;

      return res.json({
        type: reviewerType,
        personId,
        averageRating,
        totalReviews,
        reviews
      });
    }
  );
});






 // ADMIN DASHBOARD STATISTICS

app.get(
  "/api/admin/stats",
  requireRole("admin"),
  (req, res) => {
    const query = `
      SELECT
        (SELECT COUNT(*) FROM Users
          WHERE LOWER(role) = 'customer') AS totalCustomers,

        (SELECT COUNT(*) FROM Drivers)
          AS totalDrivers,

        (SELECT COUNT(*) FROM Translators)
          AS totalTranslators,

        (SELECT COUNT(*) FROM Tours)
          AS totalTours,

        (SELECT COUNT(*) FROM Bookings)
          AS totalBookings,

        (SELECT COUNT(*) FROM Bookings
          WHERE status = 'Pending')
          AS pendingBookings,

        (SELECT COUNT(*) FROM Bookings
          WHERE status = 'Cancelled')
          AS cancelledBookings,

        (SELECT COUNT(*) FROM TourReviews)
          AS totalReviews
    `;

    sql.query(
      connectionString,
      query,
      (error, rows) => {
        if (error) {
          console.error("Admin Stats Error:", error);

          return res.status(500).json({
            message: "Failed to load dashboard statistics"
          });
        }

        return res.json(rows?.[0] || {});
      }
    );
  }
);





 // ADMIN - MANAGE TOURS

function validateTour(body) {
  const { name, location, price } = body || {};

  if (
    typeof name !== "string" ||
    typeof location !== "string" ||
    !name.trim() ||
    !location.trim() ||
    name.trim().length > 100 ||
    location.trim().length > 100
  ) {
    return {
      error: "Valid tour name and location are required"
    };
  }

  const priceText = String(price ?? "").trim();

  if (!/^\d+(\.\d{1,2})?$/.test(priceText)) {
    return { error: "Enter a valid tour price" };
  }

  const amount = Number(priceText);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 99999999.99
  ) {
    return { error: "Invalid tour price" };
  }

  return {
    tour: {
      name: name.trim(),
      location: location.trim(),
      price: amount
    }
  };
}

// GET ALL TOURS FOR ADMIN

app.get(
  "/api/admin/tours",
  requireRole("admin"),
  (req, res) => {
    const query = `
      SELECT id, name, location, price
      FROM Tours
      ORDER BY id DESC
    `;

    sql.query(connectionString, query, (error, rows) => {
      if (error) {
        console.error("Admin Tours Error:", error);

        return res.status(500).json({
          message: "Failed to load tours"
        });
      }

      res.json(rows || []);
    });
  }
);


// UPLOAD TOUR IMAGE TO FRONTEND PUBLIC/IMAGES
app.post(
  "/api/admin/upload-tour-image",
  requireRole("admin"),
  (req, res) => {
    try {
      const dataUrl = String(req.body?.dataUrl || "");
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);

      if (!match) {
        return res.status(400).json({
          message: "Please select a valid PNG, JPG, or WEBP image"
        });
      }

      const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
      const buffer = Buffer.from(match[2], "base64");

      if (buffer.length > 5 * 1024 * 1024) {
        return res.status(400).json({
          message: "Image size must be under 5MB"
        });
      }

      const imagesDir = path.join(__dirname, "..", "frontend", "public", "images");
      if (!fs.existsSync(imagesDir)) {
        fs.mkdirSync(imagesDir, { recursive: true });
      }

      const fileName = `tour-${Date.now()}.${ext}`;
      const filePath = path.join(imagesDir, fileName);

      fs.writeFileSync(filePath, buffer);

      return res.status(201).json({
        message: "Image uploaded successfully",
        fileName
      });
    } catch (error) {
      console.error("Upload Tour Image Error:", error);
      return res.status(500).json({
        message: "Failed to upload image"
      });
    }
  }
);


// ADD NEW TOUR
app.post(
  "/api/admin/tours",
  requireRole("admin"),
  (req, res) => {
    const name = String(req.body?.name || "").trim();
    const location = String(req.body?.location || "").trim();
    const price = 0;

    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({
        message: "Tour name must be between 2 and 100 characters"
      });
    }

    if (location.length < 2 || location.length > 250) {
      return res.status(400).json({
        message: "Location and description must be between 2 and 250 characters"
      });
    }

    const query = `
      INSERT INTO Tours (name, location, price)
      OUTPUT
        INSERTED.id,
        INSERTED.name,
        INSERTED.location,
        INSERTED.price
      VALUES (?, ?, ?)
    `;

    sql.query(
      connectionString,
      query,
      [name, location, price],
      (error, rows) => {
        if (error) {
          console.error("Add Tour Error:", error);

          return res.status(500).json({
            message: "Failed to add tour"
          });
        }

        return res.status(201).json({
          message: "Tour added successfully",
          tour: rows?.[0]
        });
      }
    );
  }
);

// UPDATE EXISTING TOUR
app.patch(
  "/api/admin/tours/:id",
  requireRole("admin"),
  (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({
        message: "Invalid tour ID"
      });
    }

    const name = String(req.body?.name || "").trim();
    const location = String(req.body?.location || "").trim();
    const price = 0;

    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({
        message: "Tour name must be between 2 and 100 characters"
      });
    }

    if (location.length < 2 || location.length > 250) {
      return res.status(400).json({
        message: "Location and description must be between 2 and 250 characters"
      });
    }

    const query = `
      UPDATE Tours
      SET
        name = ?,
        location = ?,
        price = ?
      OUTPUT
        INSERTED.id,
        INSERTED.name,
        INSERTED.location,
        INSERTED.price
      WHERE id = ?
    `;

    sql.query(
      connectionString,
      query,
      [name, location, price, id],
      (error, rows) => {
        if (error) {
          console.error("Update Tour Error:", error);

          return res.status(500).json({
            message: "Failed to update tour"
          });
        }

        if (!rows?.length) {
          return res.status(404).json({
            message: "Tour not found"
          });
        }

        res.json({
          message: "Tour updated successfully",
          tour: rows[0]
        });
      }
    );
  }
);



// DELETE TOUR - BLOCK IF BOOKINGS EXIST

app.delete(
  "/api/admin/tours/:id",
  requireRole("admin"),
  (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({
        message: "Invalid tour ID"
      });
    }

    const query = `
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @tourId INT = ?;
      DECLARE @resultCode INT = 200;

      BEGIN TRY
        BEGIN TRANSACTION;

        IF NOT EXISTS (
          SELECT 1 FROM Tours WITH (UPDLOCK, HOLDLOCK)
          WHERE id = @tourId
        )
        BEGIN
          SET @resultCode = 404;
        END
        ELSE IF EXISTS (
          SELECT 1 FROM Bookings
          WHERE tourId = @tourId
        )
        BEGIN
          SET @resultCode = 409;
        END
        ELSE
        BEGIN
          DELETE FROM Tours WHERE id = @tourId;
        END

        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0
          ROLLBACK TRANSACTION;

        THROW;
      END CATCH;

      SELECT @resultCode AS resultCode;
    `;

    sql.query(
      connectionString,
      query,
      [id],
      (error, rows) => {
        if (error) {
          console.error("Delete Tour Error:", error);

          return res.status(500).json({
            message: "Failed to delete tour"
          });
        }

        const status = rows?.[0]?.resultCode;

        if (status === 404) {
          return res.status(404).json({
            message: "Tour not found"
          });
        }

        if (status === 409) {
          return res.status(409).json({
            message:
              "Cannot delete a tour with existing bookings"
          });
        }

        if (status !== 200) {
          return res.status(500).json({
            message: "Unexpected delete result"
          });
        }

        res.json({
          message: "Tour deleted successfully"
        });
      }
    );
  }
);










// 16. START BACKEND SERVER


app.listen(PORT, () => {
  console.log(
    `Smart Tour Backend running on http://127.0.0.1:${PORT}`
  );
});



// 17. EXPIRED REQUESTS CHECK ARE CHECKD EVERY 30 SECCOND WHILE RUNNING 
expirePendingDriverRequests();

setInterval(() => {
  expirePendingDriverRequests();
}, 30 * 1000);




 
 // 18. AUTOMATIC TRANSLATOR EXPIRY + FALLBACK

let translatorFallbackJobRunning = false;

async function processTranslatorFallbacks() {
  if (translatorFallbackJobRunning) return;

  translatorFallbackJobRunning = true;

  const query = `
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRY
      BEGIN TRANSACTION;

      DECLARE @lockResult INT;

      EXEC @lockResult = sys.sp_getapplock
        @Resource = 'TranslatorFallbackJob',
        @LockMode = 'Exclusive',
        @LockOwner = 'Transaction',
        @LockTimeout = 10000;

      IF @lockResult < 0
        THROW 50001, 'Fallback job lock unavailable', 1;

      -- Cancel requests belonging to cancelled bookings
      UPDATE tr
      SET
        tr.status = 'Cancelled',
        tr.respondedAt = SYSDATETIME()
      FROM TranslatorRequests tr
      INNER JOIN Bookings b
        ON b.id = tr.bookingId
      WHERE b.status = 'Cancelled'
        AND tr.status IN ('Pending', 'Accepted');

      -- Expire requests older than 10 minutes
      UPDATE TranslatorRequests
      SET
        status = 'Expired',
        respondedAt = SYSDATETIME()
      WHERE status = 'Pending'
        AND createdAt <= DATEADD(
          MINUTE, -10, SYSDATETIME()
        );

      -- Find the latest request for each booking
      ;WITH LatestRequests AS (
        SELECT
          tr.id,
          tr.bookingId,
          tr.status,
          tr.autoFallbackEnabled,
          ROW_NUMBER() OVER (
            PARTITION BY tr.bookingId
            ORDER BY tr.createdAt DESC, tr.id DESC
          ) AS rn
        FROM TranslatorRequests tr
      ),

      EligibleBookings AS (
        SELECT
          latest.bookingId,
          b.travelDate
        FROM LatestRequests latest
        INNER JOIN Bookings b WITH (UPDLOCK, HOLDLOCK)
          ON b.id = latest.bookingId
        WHERE latest.rn = 1
          AND latest.status IN ('Rejected', 'Expired')
          AND latest.autoFallbackEnabled = 1
          AND b.status IN ('Pending', 'Confirmed')

          -- Do not create a request if one is active
          AND NOT EXISTS (
            SELECT 1
            FROM TranslatorRequests existing
            WHERE existing.bookingId = latest.bookingId
              AND existing.status IN ('Pending', 'Accepted')
          )
      ),

      NextTranslators AS (
        SELECT
          eligible.bookingId,
          nextTranslator.id AS translatorId
        FROM EligibleBookings eligible

        CROSS APPLY (
          SELECT TOP (1)
            t.id
          FROM Translators t WITH (UPDLOCK, HOLDLOCK)
          WHERE t.available = 1

            -- Do not request the same translator again
            AND NOT EXISTS (
              SELECT 1
              FROM TranslatorRequests previous
              WHERE previous.bookingId = eligible.bookingId
                AND previous.translatorId = t.id
            )

            -- Avoid translators already requested
            -- or accepted for the same date
            AND NOT EXISTS (
              SELECT 1
              FROM TranslatorRequests busy
              INNER JOIN Bookings busyBooking
                ON busyBooking.id = busy.bookingId
              WHERE busy.translatorId = t.id
                AND busy.status IN ('Pending', 'Accepted')
                AND busyBooking.status <> 'Cancelled'
                AND busyBooking.travelDate = eligible.travelDate
            )

          ORDER BY t.id
        ) nextTranslator
      )

      -- Create a new request with a fresh 10-minute timer
      INSERT INTO TranslatorRequests (
        bookingId,
        translatorId,
        status,
        autoFallbackEnabled
      )
      SELECT
        bookingId,
        translatorId,
        'Pending',
        1
      FROM NextTranslators;

      COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
      IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

      THROW;
    END CATCH;
  `;

  try {
    await new Promise((resolve, reject) => {
      sql.query(
        connectionString,
        query,
        [],
        (error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        }
      );
    });
  } catch (error) {
    console.error("Translator Fallback Error:", error);
  } finally {
    translatorFallbackJobRunning = false;
  }
}

// Run once when the backend starts
processTranslatorFallbacks();

// Check every 15 seconds
const translatorFallbackTimer = setInterval(
  processTranslatorFallbacks,
  15000
);

translatorFallbackTimer.unref?.();


