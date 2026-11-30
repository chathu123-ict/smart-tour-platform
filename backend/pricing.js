"use strict";

const RATES = Object.freeze({
  driverPickup: 70,
  customerGoing: 100,
  customerReturn: 100,
  extraPickup: 60,
  driverReturn: 40,
});

const MAX_CUSTOMER_HOURS = 12;
const ADVANCE_PERCENTAGE = 0.1; // 10% advance deposit from total trip price

function calculateTourPrice({
  tripType,
  basePrice = 0,
  driverPickupKm = 0,
  outboundKm,
  returnKm = 0,
  extraPickupKm = 0,
  driverReturnKm = 0,
  translatorFee = 0,
  customerDurationHours,
  durationHours,
}) {
  if (!["one-way", "round-trip"].includes(tripType)) {
    throw new Error("Invalid trip type");
  }

  const inVehicleHours =
    customerDurationHours !== undefined
      ? customerDurationHours
      : durationHours;

  const values = {
    basePrice,
    driverPickupKm,
    outboundKm,
    returnKm,
    extraPickupKm,
    driverReturnKm,
    translatorFee,
    inVehicleHours,
  };

  for (const [key, value] of Object.entries(values)) {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0
    ) {
      throw new Error(`Invalid value: ${key}`);
    }
  }

  if (inVehicleHours <= 0 || inVehicleHours > MAX_CUSTOMER_HOURS) {
    throw new Error(
      `Customer travel time (${inVehicleHours} hrs) exceeds the ${MAX_CUSTOMER_HOURS}-hour limit for a day tour`
    );
  }

  if (tripType === "one-way" && returnKm !== 0) {
    throw new Error("One-way tour cannot have customer return km");
  }

  const money = (amount) => Math.round(amount * 100) / 100;

  // No base fee; driver return to base is Rs. 40/km only for one-way trips
  const effectiveDriverReturnKm = tripType === "one-way" ? driverReturnKm : 0;

  const breakdown = {
    basePrice: 0,
    driverPickupCharge: money(driverPickupKm * RATES.driverPickup),
    outboundCharge: money(outboundKm * RATES.customerGoing),
    customerReturnCharge: money(returnKm * RATES.customerReturn),
    extraPickupCharge: money(extraPickupKm * RATES.extraPickup),
    driverReturnCharge: money(effectiveDriverReturnKm * RATES.driverReturn),
    translatorCharge: money(translatorFee),
  };

  const totalPrice = money(
    Object.values(breakdown).reduce((total, charge) => total + charge, 0)
  );

  const advanceAmount = money(totalPrice * ADVANCE_PERCENTAGE);
  const balanceAmount = money(totalPrice - advanceAmount);

  return {
    tripType,
    rates: RATES,
    breakdown,
    travelCharge: money(
      totalPrice - breakdown.basePrice - breakdown.translatorCharge
    ),
    totalPrice,
    advancePercentage: 10,
    advanceAmount,
    balanceAmount,
  };
}

module.exports = {
  RATES,
  MAX_CUSTOMER_HOURS,
  ADVANCE_PERCENTAGE,
  calculateTourPrice,
};